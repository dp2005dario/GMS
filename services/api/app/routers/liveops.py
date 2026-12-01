"""LiveOps: parámetros del juego, cambios en vivo con doble llave, historial y reversión."""

import hashlib
import secrets
from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import audit, liveops
from app.auth import require_role, studio_member
from app.db import get_session
from app.models import ApiKey, ConfigParameter, ConfigVersion, Environment, Game, Membership
from app.schemas import (
    ApiKeyCreate,
    ApiKeyCreated,
    ApiKeyOut,
    ConfigChange,
    ConfigRevert,
    ConfigVersionOut,
    EnvironmentConfig,
    EnvName,
    ParameterIn,
    ParameterOut,
)

router = APIRouter(prefix="/v1/studios/{studio_id}/games/{game_id}", tags=["LiveOps"])

OPERATORS = ("owner", "admin", "developer")
APPROVERS = ("owner", "admin")


async def _game(session: AsyncSession, studio_id: UUID, game_id: UUID) -> Game:
    game = await session.scalar(select(Game).where(Game.id == game_id, Game.studio_id == studio_id))
    if game is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Juego no encontrado")
    return game


async def _environment(session: AsyncSession, game: Game, env: str) -> Environment:
    environment = next((e for e in game.environments if e.name == env), None)
    if environment is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entorno no encontrado")
    return environment


async def _parameters(session: AsyncSession, game_id: UUID) -> list[ConfigParameter]:
    query = select(ConfigParameter).where(ConfigParameter.game_id == game_id).order_by(ConfigParameter.position)
    return list(await session.scalars(query))


async def _active(session: AsyncSession, environment_id: UUID, lock: bool = False) -> ConfigVersion | None:
    query = select(ConfigVersion).where(
        ConfigVersion.environment_id == environment_id, ConfigVersion.status == "active"
    )
    if lock:
        query = query.with_for_update()
    return await session.scalar(query)


async def _next_number(session: AsyncSession, environment_id: UUID) -> int:
    query = select(func.max(ConfigVersion.number)).where(ConfigVersion.environment_id == environment_id)
    return (await session.scalar(query) or 0) + 1


async def _activate(session: AsyncSession, version: ConfigVersion) -> None:
    previous = await _active(session, version.environment_id, lock=True)
    if previous is not None and previous.id != version.id:
        previous.status = "superseded"
        await session.flush()  # libera el índice «una activa por entorno» antes de activar la nueva
    version.status = "active"
    version.activated_at = datetime.now(UTC)


# ---------- Parámetros ----------


@router.get("/parameters", response_model=list[ParameterOut])
async def list_parameters(
    game_id: UUID,
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
) -> list[ConfigParameter]:
    await _game(session, membership.studio_id, game_id)
    return await _parameters(session, game_id)


@router.put("/parameters", response_model=list[ParameterOut])
async def define_parameters(
    game_id: UUID,
    body: list[ParameterIn],
    membership: Membership = Depends(require_role(*APPROVERS)),
    session: AsyncSession = Depends(get_session),
) -> list[ConfigParameter]:
    """Define qué valores del juego se pueden cambiar en vivo y dentro de qué límites."""
    game = await _game(session, membership.studio_id, game_id)
    keys = [p.key for p in body]
    if len(keys) != len(set(keys)):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Hay parámetros repetidos")
    for p in body:
        if p.type == "number" and p.min_value is not None and p.max_value is not None:
            if not (p.min_value <= p.default_value <= p.max_value):
                raise HTTPException(
                    status.HTTP_422_UNPROCESSABLE_CONTENT,
                    f"El valor por defecto de «{p.key}» está fuera de límites",
                )
    existing = {p.key: p for p in await _parameters(session, game.id)}
    for position, incoming in enumerate(body):
        param = existing.pop(incoming.key, None) or ConfigParameter(studio_id=game.studio_id, game_id=game.id)
        for field, value in incoming.model_dump().items():
            setattr(param, field, value)
        param.position = position
        session.add(param)
    for removed in existing.values():
        await session.delete(removed)
    await session.flush()
    await audit.record(
        session,
        studio_id=game.studio_id,
        actor_id=membership.user_id,
        action="config.parameters_defined",
        resource_type="game",
        resource_id=game.id,
        data={"keys": keys},
    )
    return await _parameters(session, game.id)


# ---------- Configuración por entorno ----------


@router.get("/environments/{env}/config", response_model=EnvironmentConfig)
async def get_config(
    game_id: UUID,
    env: EnvName,
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
) -> dict:
    game = await _game(session, membership.studio_id, game_id)
    environment = await _environment(session, game, env)
    parameters = await _parameters(session, game.id)
    active = await _active(session, environment.id)
    pending = await session.scalars(
        select(ConfigVersion)
        .where(ConfigVersion.environment_id == environment.id, ConfigVersion.status == "pending")
        .order_by(ConfigVersion.number)
    )
    return {
        "environment": env,
        "active": active,
        "values": liveops.effective_values(parameters, active.values if active else None),
        "parameters": parameters,
        "pending": list(pending),
    }


@router.get("/environments/{env}/config/history", response_model=list[ConfigVersionOut])
async def config_history(
    game_id: UUID,
    env: EnvName,
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
    limit: int = 30,
) -> list[ConfigVersion]:
    game = await _game(session, membership.studio_id, game_id)
    environment = await _environment(session, game, env)
    result = await session.scalars(
        select(ConfigVersion)
        .where(ConfigVersion.environment_id == environment.id)
        .order_by(ConfigVersion.number.desc())
        .limit(min(max(limit, 1), 100))
    )
    return list(result)


@router.post("/environments/{env}/config", response_model=ConfigVersionOut, status_code=status.HTTP_201_CREATED)
async def change_config(
    game_id: UUID,
    env: EnvName,
    body: ConfigChange,
    membership: Membership = Depends(require_role(*OPERATORS)),
    session: AsyncSession = Depends(get_session),
) -> ConfigVersion:
    """Cambia valores en vivo. Dentro del corredor seguro se aplica al instante; fuera, o si el
    parámetro es crítico, queda pendiente hasta que otra persona lo apruebe (doble llave)."""
    game = await _game(session, membership.studio_id, game_id)
    environment = await _environment(session, game, env)
    parameters = await _parameters(session, game.id)
    active = await _active(session, environment.id, lock=True)
    current = liveops.effective_values(parameters, active.values if active else None)
    evaluation = liveops.evaluate(parameters, current, body.changes)
    if evaluation.errors:
        detail = "; ".join(f"{k}: {v}" for k, v in evaluation.errors.items())
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, detail)
    if not evaluation.changes:
        raise HTTPException(status.HTTP_409_CONFLICT, "Los valores ya son esos: no hay nada que cambiar")
    if evaluation.needs_approval and not (body.reason and body.reason.strip()):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "Este cambio necesita aprobación: explica el motivo (" + "; ".join(evaluation.approval_reasons) + ")",
        )
    version = ConfigVersion(
        studio_id=game.studio_id,
        game_id=game.id,
        environment_id=environment.id,
        number=await _next_number(session, environment.id),
        values=evaluation.values,
        changes=evaluation.changes,
        reason=body.reason,
        status="pending",
        needs_approval_because="; ".join(evaluation.approval_reasons) or None,
        created_by=membership.user_id,
    )
    session.add(version)
    await session.flush()
    if not evaluation.needs_approval:
        await _activate(session, version)
    await audit.record(
        session,
        studio_id=game.studio_id,
        actor_id=membership.user_id,
        action="config.changed" if version.status == "active" else "config.proposed",
        resource_type="config",
        resource_id=version.id,
        data={"game": game.slug, "env": env, "number": version.number, "changes": evaluation.changes},
    )
    await session.flush()
    await session.refresh(version)
    return version


async def _pending(session: AsyncSession, studio_id: UUID, game_id: UUID, version_id: UUID) -> ConfigVersion:
    version = await session.scalar(
        select(ConfigVersion).where(ConfigVersion.id == version_id, ConfigVersion.game_id == game_id).with_for_update()
    )
    if version is None or version.studio_id != studio_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Versión no encontrada")
    if version.status != "pending":
        raise HTTPException(status.HTTP_409_CONFLICT, f"La versión ya está «{version.status}»")
    return version


@router.post("/config/{version_id}/approve", response_model=ConfigVersionOut)
async def approve_config(
    game_id: UUID,
    version_id: UUID,
    membership: Membership = Depends(require_role(*APPROVERS)),
    session: AsyncSession = Depends(get_session),
) -> ConfigVersion:
    """Segunda llave: la aprueba alguien distinto de quien propuso el cambio."""
    version = await _pending(session, membership.studio_id, game_id, version_id)
    if version.created_by == membership.user_id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "La doble llave exige que apruebe otra persona")
    active = await _active(session, version.environment_id, lock=True)
    if active is not None and active.number > version.number:
        # Desde que se propuso hubo otros cambios: aprobarla pisaría valores sin que nadie lo viera.
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "La configuración cambió después de esta propuesta: hay que proponerla de nuevo",
        )
    version.reviewed_by = membership.user_id
    await _activate(session, version)
    await audit.record(
        session,
        studio_id=version.studio_id,
        actor_id=membership.user_id,
        action="config.approved",
        resource_type="config",
        resource_id=version.id,
        data={"number": version.number, "changes": version.changes},
    )
    await session.flush()
    await session.refresh(version)
    return version


@router.post("/config/{version_id}/reject", response_model=ConfigVersionOut)
async def reject_config(
    game_id: UUID,
    version_id: UUID,
    membership: Membership = Depends(require_role(*APPROVERS)),
    session: AsyncSession = Depends(get_session),
) -> ConfigVersion:
    version = await _pending(session, membership.studio_id, game_id, version_id)
    version.status = "rejected"
    version.reviewed_by = membership.user_id
    await audit.record(
        session,
        studio_id=version.studio_id,
        actor_id=membership.user_id,
        action="config.rejected",
        resource_type="config",
        resource_id=version.id,
        data={"number": version.number},
    )
    await session.flush()
    await session.refresh(version)
    return version


@router.post("/environments/{env}/config/revert", response_model=ConfigVersionOut)
async def revert_config(
    game_id: UUID,
    env: EnvName,
    body: ConfigRevert,
    membership: Membership = Depends(require_role(*OPERATORS)),
    session: AsyncSession = Depends(get_session),
) -> ConfigVersion:
    """«Revertir configuración»: vuelve a los valores de una versión anterior al instante.
    Es una acción de seguridad, así que no espera aprobación; queda en la crónica."""
    game = await _game(session, membership.studio_id, game_id)
    environment = await _environment(session, game, env)
    target = await session.scalar(
        select(ConfigVersion).where(
            ConfigVersion.environment_id == environment.id, ConfigVersion.number == body.to_number
        )
    )
    if target is None or target.status in ("pending", "rejected"):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Solo se puede volver a una versión que llegó a estar activa")
    parameters = await _parameters(session, game.id)
    active = await _active(session, environment.id, lock=True)
    current = liveops.effective_values(parameters, active.values if active else None)
    restored = liveops.effective_values(parameters, target.values)
    changes = {k: {"from": current.get(k), "to": v} for k, v in restored.items() if current.get(k) != v}
    if not changes:
        raise HTTPException(status.HTTP_409_CONFLICT, "La configuración actual ya es esa")
    version = ConfigVersion(
        studio_id=game.studio_id,
        game_id=game.id,
        environment_id=environment.id,
        number=await _next_number(session, environment.id),
        values=restored,
        changes=changes,
        reason=body.reason or f"Revertido a la versión {body.to_number}",
        status="pending",
        created_by=membership.user_id,
    )
    session.add(version)
    await session.flush()
    await _activate(session, version)
    await audit.record(
        session,
        studio_id=game.studio_id,
        actor_id=membership.user_id,
        action="config.reverted",
        resource_type="config",
        resource_id=version.id,
        data={"env": env, "number": version.number, "to_number": body.to_number, "changes": changes},
    )
    await session.flush()
    await session.refresh(version)
    return version


# ---------- Claves de entorno (las usa el juego) ----------


def hash_key(key: str) -> str:
    return hashlib.sha256(key.encode()).hexdigest()


@router.post("/environments/{env}/keys", response_model=ApiKeyCreated, status_code=status.HTTP_201_CREATED)
async def create_key(
    game_id: UUID,
    env: EnvName,
    body: ApiKeyCreate,
    membership: Membership = Depends(require_role(*APPROVERS)),
    session: AsyncSession = Depends(get_session),
) -> dict:
    game = await _game(session, membership.studio_id, game_id)
    environment = await _environment(session, game, env)
    # Formato: gms_<entorno>_<estudio>_<secreto>. El estudio permite buscarla con RLS; el secreto,
    # 256 bits aleatorios. Solo se guarda su hash: si roban la base, las claves no sirven.
    secret = secrets.token_urlsafe(32)
    key = f"gms_{env}_{game.studio_id.hex}_{secret}"
    api_key = ApiKey(
        studio_id=game.studio_id,
        game_id=game.id,
        environment_id=environment.id,
        label=body.label,
        prefix=key[: len(f"gms_{env}_") + 8],
        key_hash=hash_key(key),
        created_by=membership.user_id,
    )
    session.add(api_key)
    await session.flush()
    await audit.record(
        session,
        studio_id=game.studio_id,
        actor_id=membership.user_id,
        action="api_key.created",
        resource_type="api_key",
        resource_id=api_key.id,
        data={"env": env, "label": body.label, "prefix": api_key.prefix},
    )
    await session.refresh(api_key)
    return {**ApiKeyOut.model_validate(api_key).model_dump(), "key": key}


@router.get("/environments/{env}/keys", response_model=list[ApiKeyOut])
async def list_keys(
    game_id: UUID,
    env: EnvName,
    membership: Membership = Depends(require_role(*APPROVERS)),
    session: AsyncSession = Depends(get_session),
) -> list[ApiKey]:
    game = await _game(session, membership.studio_id, game_id)
    environment = await _environment(session, game, env)
    result = await session.scalars(
        select(ApiKey).where(ApiKey.environment_id == environment.id).order_by(ApiKey.created_at.desc())
    )
    return list(result)


@router.post("/keys/{key_id}/revoke", response_model=ApiKeyOut)
async def revoke_key(
    game_id: UUID,
    key_id: UUID,
    membership: Membership = Depends(require_role(*APPROVERS)),
    session: AsyncSession = Depends(get_session),
) -> ApiKey:
    api_key = await session.scalar(select(ApiKey).where(ApiKey.id == key_id, ApiKey.game_id == game_id))
    if api_key is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Clave no encontrada")
    if api_key.revoked_at is None:
        api_key.revoked_at = datetime.now(UTC)
        await audit.record(
            session,
            studio_id=api_key.studio_id,
            actor_id=membership.user_id,
            action="api_key.revoked",
            resource_type="api_key",
            resource_id=api_key.id,
            data={"prefix": api_key.prefix},
        )
    return api_key
