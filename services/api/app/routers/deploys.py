"""Despliegues: qué versión juega cada plataforma y lanzamientos graduales con reversión automática."""

from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app import audit, deploys, people
from app.auth import require, studio_member
from app.db import get_session
from app.demo import DEMO_DEPLOY, DEMO_SLUG
from app.models import (
    Build,
    Environment,
    Game,
    GamePlatform,
    GuardRule,
    Membership,
    Release,
    Rollout,
    RolloutCheck,
    Studio,
    User,
)
from app.permissions import allowed, roles_for
from app.routers.telemetry import get_redis

router = APIRouter(prefix="/v1/studios/{studio_id}/games/{game_id}/environments/{env}/deploys", tags=["Despliegues"])

APPROVERS = roles_for("deploys.promote")


class RolloutIn(BaseModel):
    build_number: int = Field(ge=1, description="Número de la build a desplegar")
    stages: list[int] = Field(default_factory=lambda: list(deploys.DEFAULT_STAGES), min_length=1, max_length=8)
    bake_seconds: int = Field(default=deploys.DEFAULT_BAKE_SECONDS, ge=30, le=86_400)
    thresholds: dict = Field(default_factory=dict)
    reason: str | None = Field(default=None, max_length=300)

    @field_validator("stages")
    @classmethod
    def _stages(cls, v: list[int]) -> list[int]:
        if any(not 1 <= s <= 100 for s in v) or v != sorted(set(v)) or v[-1] != 100:
            raise ValueError("Las etapas deben ser porcentajes crecientes entre 1 y 100 y terminar en 100")
        return v

    @field_validator("thresholds")
    @classmethod
    def _thresholds(cls, v: dict) -> dict:
        unknown = set(v) - set(deploys.DEFAULT_THRESHOLDS)
        if unknown:
            raise ValueError(f"Umbrales desconocidos: {', '.join(sorted(unknown))}")
        if any(not isinstance(x, int | float) or x < 0 for x in v.values()):
            raise ValueError("Los umbrales deben ser números positivos")
        return v


async def _scope(session: AsyncSession, studio_id: UUID, game_id: UUID, env: str) -> tuple[Game, Environment]:
    game = await session.scalar(select(Game).where(Game.id == game_id, Game.studio_id == studio_id))
    if game is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Juego no encontrado")
    environment = await session.scalar(
        select(Environment).where(Environment.game_id == game.id, Environment.name == env)
    )
    if environment is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entorno no encontrado")
    return game, environment


def _build(b: Build | None) -> dict | None:
    if b is None:
        return None
    return {
        "id": str(b.id),
        "number": b.number,
        "version": b.version,
        "platform": b.platform,
        "label": deploys.telemetry_version(b),
        "status": b.status,
    }


async def _rollout(session: AsyncSession, r: Rollout, checks: int = 0) -> dict:
    out = {
        "id": str(r.id),
        "platform": r.platform,
        "status": r.status,
        "stages": r.stages,
        "stage": r.stage,
        "percent": r.percent,
        "bake_seconds": r.bake_seconds,
        "thresholds": deploys.DEFAULT_THRESHOLDS | r.thresholds,
        "stage_started_at": r.stage_started_at.isoformat(),
        "reason": r.reason,
        "created_by": await session.scalar(select(User.display_name).where(User.id == r.created_by))
        if r.created_by
        else None,
        "approved_by": await session.scalar(select(User.display_name).where(User.id == r.approved_by))
        if r.approved_by
        else None,
        "created_at": r.created_at.isoformat(),
        "finished_at": r.finished_at.isoformat() if r.finished_at else None,
        "build": _build(await session.get(Build, r.build_id)),
        "baseline": _build(await session.get(Build, r.baseline_build_id)) if r.baseline_build_id else None,
    }
    if checks:
        rows = await session.scalars(
            select(RolloutCheck).where(RolloutCheck.rollout_id == r.id).order_by(RolloutCheck.id.desc()).limit(checks)
        )
        out["checks"] = [
            {
                "at": c.created_at.isoformat(),
                "stage": c.stage,
                "percent": c.percent,
                "canary": c.canary,
                "baseline": c.baseline,
                "verdict": c.verdict,
                "action": c.action,
                "reasons": c.reasons,
            }
            for c in rows
        ]
    return out


@router.get("")
async def overview(
    game_id: UUID,
    env: str,
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Versión estable de cada plataforma, lanzamientos en curso y los últimos terminados."""
    game, environment = await _scope(session, membership.studio_id, game_id, env)
    platforms = list(await session.scalars(select(GamePlatform.platform).where(GamePlatform.game_id == game.id)))
    releases = {
        r.platform: r for r in await session.scalars(select(Release).where(Release.environment_id == environment.id))
    }
    rollouts = list(
        await session.scalars(
            select(Rollout)
            .where(Rollout.environment_id == environment.id)
            .order_by(Rollout.created_at.desc())
            .limit(30)
        )
    )
    live = {r.platform: r for r in rollouts if r.status in ("awaiting", "running", "paused")}
    rows = []
    for p in sorted(platforms):
        stable_build = await session.get(Build, releases[p].build_id) if p in releases else None
        rows.append(
            {
                "platform": p,
                "stable": _build(stable_build),
                "rollout": await _rollout(session, live[p], checks=40) if p in live else None,
            }
        )
    history = [await _rollout(session, r) for r in rollouts if r.status not in ("awaiting", "running", "paused")][:10]
    return {"env": env, "platforms": rows, "history": history}


@router.post("/rollouts", status_code=status.HTTP_201_CREATED)
async def start_rollout(
    game_id: UUID,
    env: str,
    body: RolloutIn,
    membership: Membership = Depends(require("deploys.operate")),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Empieza un lanzamiento. Si la plataforma aún no tiene versión estable, se publica directamente."""
    game, environment = await _scope(session, membership.studio_id, game_id, env)
    build = await session.scalar(select(Build).where(Build.game_id == game.id, Build.number == body.build_number))
    if build is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"No existe la build #{body.build_number}")
    if build.status != "uploaded":
        raise HTTPException(status.HTTP_409_CONFLICT, "Solo se pueden desplegar builds subidas y verificadas")
    current = await session.get(Release, (environment.id, build.platform))
    if current and current.build_id == build.id:
        raise HTTPException(status.HTTP_409_CONFLICT, "Esa build ya es la versión estable")
    now = datetime.now(UTC)
    first = current is None
    # Guardián de producción: con la regla en 2 llaves, el lanzamiento espera a que otra persona lo apruebe
    awaiting = env == "prod" and await guard_approvals(session, game.studio_id, "deploys.production") >= 2
    thresholds = dict(body.thresholds)
    studio = await session.get(Studio, game.studio_id)
    if studio and studio.slug == DEMO_SLUG:
        # La demo tiene ~100–200 jugadores simulados: se juzga antes, con la misma prueba estadística
        thresholds = DEMO_DEPLOY["thresholds"] | thresholds
    rollout = Rollout(
        studio_id=game.studio_id,
        game_id=game.id,
        environment_id=environment.id,
        platform=build.platform,
        build_id=build.id,
        baseline_build_id=current.build_id if current else None,
        status="awaiting" if awaiting else "completed" if first else "running",
        stages=[100] if first else body.stages,
        stage=0,
        percent=0 if awaiting else 100 if first else body.stages[0],
        bake_seconds=body.bake_seconds,
        thresholds=thresholds,
        stage_started_at=now,
        reason=body.reason,
        created_by=membership.user_id,
        finished_at=now if first and not awaiting else None,
    )
    platform = build.platform  # tras un fallo de flush los objetos caducan: se guarda antes
    session.add(rollout)
    try:
        await session.flush()
    except IntegrityError:
        raise HTTPException(
            status.HTTP_409_CONFLICT, f"Ya hay un lanzamiento en curso para {platform} en {env}"
        ) from None
    if first and not awaiting:
        session.add(
            Release(
                environment_id=environment.id,
                platform=build.platform,
                studio_id=game.studio_id,
                game_id=game.id,
                build_id=build.id,
            )
        )
        await session.flush()
    await audit.record(
        session,
        studio_id=game.studio_id,
        actor_id=membership.user_id,
        action="deploy.requested" if awaiting else "deploy.released" if first else "deploy.started",
        resource_type="rollout",
        resource_id=rollout.id,
        data={
            "game_id": str(game.id),
            "env": env,
            "platform": build.platform,
            "version": deploys.telemetry_version(build),
            "percent": rollout.percent,
        },
    )
    return await _rollout(session, rollout)


async def _live(session: AsyncSession, game: Game, environment: Environment, rollout_id: UUID) -> Rollout:
    rollout = await session.scalar(
        select(Rollout)
        .where(Rollout.id == rollout_id, Rollout.environment_id == environment.id, Rollout.game_id == game.id)
        .with_for_update()
    )
    if rollout is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Lanzamiento no encontrado")
    return rollout


async def guard_approvals(session: AsyncSession, studio_id: UUID, action: str) -> int:
    stored = {
        r.action: r.approvals for r in await session.scalars(select(GuardRule).where(GuardRule.studio_id == studio_id))
    }
    return people.approvals_for(action, stored)


class ApprovalIn(BaseModel):
    approve: bool
    reason: str | None = Field(default=None, max_length=300)


async def decide(
    session: AsyncSession,
    game: Game,
    environment: Environment,
    rollout: Rollout,
    approver_id: UUID,
    approve: bool,
    reason: str | None = None,
) -> None:
    """Aplica la segunda llave (o el rechazo) a un lanzamiento que espera. También la usa la demo (app/demo.py)."""
    now = datetime.now(UTC)
    rollout.approved_by, rollout.approved_at = approver_id, now
    build = await session.get(Build, rollout.build_id)
    current = await session.get(Release, (environment.id, rollout.platform))
    released = False
    if not approve:
        rollout.status, rollout.finished_at = "cancelled", now
    elif current is not None and current.build_id == rollout.build_id:
        raise HTTPException(status.HTTP_409_CONFLICT, "Esa build ya es la versión estable")
    elif current is None:
        # Primera versión de la plataforma: se publica directamente
        rollout.status, rollout.percent, rollout.finished_at = "completed", 100, now
        session.add(
            Release(
                environment_id=environment.id,
                platform=rollout.platform,
                studio_id=game.studio_id,
                game_id=game.id,
                build_id=rollout.build_id,
            )
        )
        released = True
    else:
        rollout.baseline_build_id = current.build_id
        rollout.status, rollout.percent, rollout.stage_started_at = "running", rollout.stages[0], now
    await session.flush()
    await audit.record(
        session,
        studio_id=game.studio_id,
        actor_id=approver_id,
        action="deploy.approved" if approve else "deploy.rejected",
        resource_type="rollout",
        resource_id=rollout.id,
        data={
            "game_id": str(game.id),
            "env": environment.name,
            "platform": rollout.platform,
            "version": deploys.telemetry_version(build),
            # El recibo: la huella exacta de lo que se aprobó
            "build_id": str(build.id),
            "sha256": build.sha256,
            "released": released,
            "reason": reason,
        },
    )


@router.post("/rollouts/{rollout_id}/approval")
async def approve_rollout(
    game_id: UUID,
    env: str,
    rollout_id: UUID,
    body: ApprovalIn,
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Segunda llave de un lanzamiento a producción: la da otra persona con «deploys.approve». La aprobación
    queda ligada a esa build exacta (el lanzamiento no se puede cambiar: otra build es otra petición)."""
    if not allowed("deploys.approve", membership.role, limited=membership.game_ids is not None):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Tu rol no permite dar la segunda llave")
    game, environment = await _scope(session, membership.studio_id, game_id, env)
    rollout = await _live(session, game, environment, rollout_id)
    if rollout.status != "awaiting":
        raise HTTPException(status.HTTP_409_CONFLICT, "Este lanzamiento no espera ninguna aprobación")
    if rollout.created_by == membership.user_id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "La doble llave exige que apruebe otra persona")
    await decide(session, game, environment, rollout, membership.user_id, body.approve, body.reason)
    return await _rollout(session, rollout)


@router.post("/rollouts/{rollout_id}/{action}")
async def control(
    game_id: UUID,
    env: str,
    rollout_id: UUID,
    action: str,
    membership: Membership = Depends(require("deploys.operate")),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """pause · resume · promote (salta a la siguiente etapa; solo owner/admin) · rollback."""
    game, environment = await _scope(session, membership.studio_id, game_id, env)
    rollout = await _live(session, game, environment, rollout_id)
    allowed = {
        "pause": ("running",),
        "resume": ("paused",),
        "promote": ("running", "paused"),
        "rollback": ("running", "paused"),
    }
    if action not in allowed:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Acción desconocida")
    if rollout.status not in allowed[action]:
        raise HTTPException(status.HTTP_409_CONFLICT, f"No se puede «{action}» un lanzamiento {rollout.status}")
    if action == "promote":
        if membership.role not in APPROVERS:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Saltarse la espera de una etapa requiere owner o admin")
        rollout.status = "running"
        step = "complete" if rollout.stage >= len(rollout.stages) - 1 else "advance"
        await deploys.apply(session, rollout, step, ["Promovido a mano"], actor=membership.user_id)
    elif action == "rollback":
        await deploys.apply(session, rollout, "rollback", [], actor=membership.user_id)
    else:
        await deploys.apply(session, rollout, action, [], actor=membership.user_id)
    return await _rollout(session, rollout, checks=40)


@router.get("/rollouts/{rollout_id}/health")
async def live_health(
    game_id: UUID,
    env: str,
    rollout_id: UUID,
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
    client=Depends(get_redis),
) -> dict:
    """Salud en directo de la versión nueva frente a la estable en la etapa actual."""
    game, environment = await _scope(session, membership.studio_id, game_id, env)
    rollout = await session.scalar(select(Rollout).where(Rollout.id == rollout_id, Rollout.game_id == game.id))
    if rollout is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Lanzamiento no encontrado")
    canary_build = await session.get(Build, rollout.build_id)
    canary = await deploys.health(
        client, game.id, env, deploys.telemetry_version(canary_build), rollout.stage_started_at
    )
    baseline = None
    if rollout.baseline_build_id:
        base_build = await session.get(Build, rollout.baseline_build_id)
        baseline = await deploys.health(
            client, game.id, env, deploys.telemetry_version(base_build), rollout.stage_started_at
        )
    verdict, reasons = deploys.evaluate(canary, baseline, rollout.thresholds)
    return {
        "canary": canary.as_dict(),
        "baseline": baseline.as_dict() if baseline else None,
        "verdict": verdict,
        "reasons": reasons,
    }
