"""Personas y accesos (pantalla 9, bloque 6.4): presencia voluntaria, kit de bienvenida, limpieza de permisos,
salida segura, guardián de producción, almacenamiento y conexiones."""

import asyncio
import logging
import time
from datetime import UTC, datetime, timedelta
from urllib.parse import urlparse
from uuid import UUID

import anyio
import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app import audit, avatars, health, mailer, people
from app.auth import active, current_user, require, studio_member
from app.config import settings
from app.db import get_session
from app.demo import VISITOR_SUB
from app.models import (
    Asset,
    ConfigVersion,
    Environment,
    Game,
    GuardRule,
    Invitation,
    Membership,
    PermissionUse,
    Rollout,
    Studio,
    User,
)
from app.permissions import ROLE_INFO, allowed
from app.storage import get_storage

router = APIRouter(tags=["Equipo"])
log = logging.getLogger("gms.access")


def _limited(m: Membership) -> bool:
    return m.game_ids is not None


# ---------- Presencia voluntaria ----------


class PresenceIn(BaseModel):
    status: str | None = Field(description="available · busy · away · null (no compartir)")
    hours: int = Field(default=people.PRESENCE_HOURS, ge=1, le=12, description="Se apaga sola pasado este tiempo")


@router.put("/v1/me/presence")
async def set_presence(
    body: PresenceIn, user: User = Depends(current_user), session: AsyncSession = Depends(get_session)
) -> dict:
    """La disponibilidad la comparte la persona si quiere; GMS nunca la deduce de lo que hace."""
    if body.status is not None and body.status not in people.PRESENCE:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Disponibilidad desconocida")
    if user.external_id == VISITOR_SUB:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, "El visitante de la demo es compartido: no comparte disponibilidad"
        )
    now = datetime.now(UTC)
    user.presence = body.status
    user.presence_until = now + timedelta(hours=body.hours) if body.status else None
    await session.flush()
    return {"presence": user.presence, "until": user.presence_until}


@router.get("/v1/me/presence")
async def get_presence(user: User = Depends(current_user)) -> dict:
    now = datetime.now(UTC)
    current = people.presence_of(user.presence, user.presence_until, now)
    return {"presence": current, "until": user.presence_until if current else None}


# ---------- Kit de bienvenida ----------


async def _used(session: AsyncSession, studio_id: UUID, user_id: UUID) -> set[str]:
    rows = await session.scalars(
        select(PermissionUse.permission).where(PermissionUse.studio_id == studio_id, PermissionUse.user_id == user_id)
    )
    return set(rows)


@router.get("/v1/studios/{studio_id}/kit")
async def welcome_kit(
    role: str | None = None,
    membership: Membership = Depends(studio_member),
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Tu kit (con lo que ya hiciste) o, con `role`, la plantilla de un rol (para quien invita)."""
    if role is not None and role != membership.role:
        if role not in people.KIT_STEPS:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Rol desconocido")
        if not allowed("team.invite", membership.role, limited=_limited(membership)):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Tu rol no permite ver las plantillas de otros roles")
        return {**people.kit(role, limited=False, done=set(), used=set(), has_photo=False), "template": True}
    out = people.kit(
        membership.role,
        limited=_limited(membership),
        done=set(membership.onboarding or []),
        used=await _used(session, membership.studio_id, user.id),
        has_photo=avatars.url(user) is not None,
    )
    return {**out, "template": False}


class StepIn(BaseModel):
    done: bool


@router.put("/v1/studios/{studio_id}/kit/{step}")
async def mark_step(
    step: str,
    body: StepIn,
    membership: Membership = Depends(studio_member),
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
) -> dict:
    if step not in people.manual_steps(membership.role):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Ese paso no se marca a mano (se marca solo al hacerlo)")
    current = set(membership.onboarding or [])
    membership.onboarding = sorted(current | {step} if body.done else current - {step})
    await session.flush()
    return {
        **people.kit(
            membership.role,
            limited=_limited(membership),
            done=set(membership.onboarding),
            used=await _used(session, membership.studio_id, user.id),
            has_photo=avatars.url(user) is not None,
        ),
        "template": False,
    }


# ---------- Limpieza de permisos ----------


@router.get("/v1/studios/{studio_id}/access-review")
async def access_review(
    membership: Membership = Depends(require("team.manage")), session: AsyncSession = Depends(get_session)
) -> dict:
    rows = (
        await session.execute(
            select(Membership, User)
            .join(User, User.id == Membership.user_id)
            .where(Membership.studio_id == membership.studio_id)
        )
    ).all()
    uses: dict[UUID, dict[str, datetime]] = {}
    for u in await session.scalars(select(PermissionUse).where(PermissionUse.studio_id == membership.studio_id)):
        uses.setdefault(u.user_id, {})[u.permission] = u.last_used_at
    members = [
        people.MemberAccess(
            user_id=str(user.id),
            name=user.display_name,
            role=m.role,
            limited=_limited(m),
            joined_at=m.created_at,
            expires_at=m.expires_at,
            reviewed_at=m.reviewed_at,
            uses=uses.get(user.id, {}),
        )
        for m, user in rows
        if user.external_id != VISITOR_SUB
    ]
    review = people.access_review(members, datetime.now(UTC))
    photos = {str(user.id): avatars.url(user) for _, user in rows}
    labels = {z["key"]: z["label"] for z in _zones()}
    for item in review["items"]:
        item["avatar_url"] = photos.get(item["user_id"])
        if item["kind"] == "unused":
            item["zone_labels"] = [labels[z] for z in item["zones"]]
            item["suggestion_label"] = ROLE_INFO[item["suggestion"]][0] if item["suggestion"] else None
    return review


def _zones() -> list[dict]:
    from app.permissions import matrix

    return matrix()["zones"]


@router.post("/v1/studios/{studio_id}/members/{user_id}/reviewed", status_code=status.HTTP_204_NO_CONTENT)
async def mark_reviewed(
    user_id: UUID,
    membership: Membership = Depends(require("team.manage")),
    session: AsyncSession = Depends(get_session),
) -> None:
    """«Se queda como está»: no vuelve a salir en la limpieza hasta dentro de 30 días."""
    result = await session.execute(
        update(Membership)
        .where(Membership.studio_id == membership.studio_id, Membership.user_id == user_id)
        .values(reviewed_at=datetime.now(UTC))
    )
    if result.rowcount == 0:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No es miembro de este estudio")


# ---------- Salida segura ----------


async def _offboarding_plan(session: AsyncSession, studio_id: UUID, user_id: UUID) -> dict:
    target = await session.scalar(
        select(Membership).where(Membership.studio_id == studio_id, Membership.user_id == user_id)
    )
    if target is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No es miembro de este estudio")
    name = await session.scalar(select(User.display_name).where(User.id == user_id))
    assets = list(
        await session.scalars(
            select(Asset).where(Asset.studio_id == studio_id, Asset.owner_id == user_id).order_by(Asset.name)
        )
    )
    now = datetime.now(UTC)
    invitations = list(
        await session.scalars(
            select(Invitation).where(
                Invitation.studio_id == studio_id,
                Invitation.created_by == user_id,
                Invitation.accepted_at.is_(None),
                Invitation.revoked_at.is_(None),
                Invitation.expires_at > now,
            )
        )
    )
    proposals = await session.scalar(
        select(ConfigVersion.id)
        .where(
            ConfigVersion.studio_id == studio_id,
            ConfigVersion.created_by == user_id,
            ConfigVersion.status == "pending",
        )
        .limit(1)
    )
    awaiting = await session.scalar(
        select(Rollout.id)
        .where(Rollout.studio_id == studio_id, Rollout.created_by == user_id, Rollout.status == "awaiting")
        .limit(1)
    )
    candidates = (
        await session.execute(
            select(Membership, User)
            .join(User, User.id == Membership.user_id)
            .where(Membership.studio_id == studio_id, Membership.user_id != user_id)
        )
    ).all()
    return {
        "target": target,
        "name": name,
        "assets": assets,
        "invitations": invitations,
        "out": {
            "user_id": user_id,
            "name": name,
            "role": target.role,
            "assets": [{"id": a.id, "name": a.name, "review_status": a.review_status} for a in assets],
            "invitations": len(invitations),
            "pending_approvals": bool(proposals or awaiting),
            "reassign_to": [
                {"user_id": u.id, "name": u.display_name, "avatar_url": avatars.url(u), "role": m.role}
                for m, u in candidates
                if active(m)
                and m.game_ids is None
                and u.external_id != VISITOR_SUB
                and allowed("assets.upload", m.role)
            ],
            "keeps": [
                "La autoría: lo que subió y la crónica siguen a su nombre",
                "Sus builds, versiones de assets y comentarios",
            ],
        },
    }


@router.get("/v1/studios/{studio_id}/members/{user_id}/offboarding")
async def offboarding_plan(
    user_id: UUID,
    membership: Membership = Depends(require("team.manage")),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Qué hará la salida segura, antes de hacerla."""
    return (await _offboarding_plan(session, membership.studio_id, user_id))["out"]


class OffboardIn(BaseModel):
    reassign_to: UUID | None = Field(default=None, description="Quién se hace responsable de sus assets")


@router.post("/v1/studios/{studio_id}/members/{user_id}/offboarding", status_code=status.HTTP_204_NO_CONTENT)
async def offboard(
    user_id: UUID,
    body: OffboardIn,
    membership: Membership = Depends(require("team.manage")),
    session: AsyncSession = Depends(get_session),
) -> None:
    """Salida segura: revoca su acceso y sus invitaciones pendientes, y pasa sus assets a otra persona.
    La autoría no se toca: lo que hizo sigue a su nombre en la crónica, las versiones y los comentarios."""
    studio_id = membership.studio_id
    if user_id == membership.user_id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Para irte tú, usa «Salir del estudio»")
    await session.execute(select(Studio.id).where(Studio.id == studio_id).with_for_update())
    plan = await _offboarding_plan(session, studio_id, user_id)
    target: Membership = plan["target"]
    visitor = await session.scalar(select(User.id).where(User.external_id == VISITOR_SUB))
    if user_id == visitor:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Sin el visitante, la demo se quedaría sin nadie que la pruebe")
    if target.role == "owner":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "A un propietario no se le aplica la salida segura")
    if plan["assets"]:
        valid = {c["user_id"] for c in plan["out"]["reassign_to"]}
        if body.reassign_to is None or body.reassign_to not in valid:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Elige quién se hace responsable de sus assets")
    now = datetime.now(UTC)
    for inv in plan["invitations"]:
        inv.revoked_at, inv.revoked_by = now, membership.user_id
    for asset in plan["assets"]:
        asset.owner_id = body.reassign_to
    new_owner = (
        await session.scalar(select(User.display_name).where(User.id == body.reassign_to)) if body.reassign_to else None
    )
    await session.flush()
    # Primero la crónica (luego RLS ya no deja leer la entrada anterior si se va quien escribe)
    await audit.record(
        session,
        studio_id=studio_id,
        actor_id=membership.user_id,
        action="member.offboarded",
        resource_type="member",
        resource_id=user_id,
        data={
            "name": plan["name"],
            "role": target.role,
            "assets": len(plan["assets"]),
            "to": new_owner,
            "invitations_revoked": len(plan["invitations"]),
        },
    )
    await session.delete(target)
    await session.flush()


async def expire_passes(session: AsyncSession, now: datetime | None = None) -> int:
    """Al caducar un pase, sus entregas (assets de los que es responsable) pasan a quien le invitó.
    Lo llama una tarea de fondo con la sesión del propietario (sin RLS). Devuelve cuántos pases trató."""
    now = now or datetime.now(UTC)
    expired = (
        await session.execute(
            select(Membership, User)
            .join(User, User.id == Membership.user_id)
            .where(Membership.expires_at.is_not(None), Membership.expires_at <= now)
        )
    ).all()
    handled = 0
    for m, user in expired:
        assets = list(
            await session.scalars(select(Asset).where(Asset.studio_id == m.studio_id, Asset.owner_id == m.user_id))
        )
        if not assets:
            continue
        heir = m.invited_by or await session.scalar(
            select(Membership.user_id)
            .where(Membership.studio_id == m.studio_id, Membership.role == "owner")
            .order_by(Membership.created_at)
            .limit(1)
        )
        for asset in assets:
            asset.owner_id = heir
        heir_name = await session.scalar(select(User.display_name).where(User.id == heir))
        await audit.record(
            session,
            studio_id=m.studio_id,
            actor_id=None,
            action="member.pass_expired",
            resource_type="member",
            resource_id=m.user_id,
            data={"name": user.display_name, "assets": len(assets), "to": heir_name},
        )
        handled += 1
    return handled


async def run_pass_expiry(stop: asyncio.Event, every_s: float = 600) -> None:
    from app.demo import _system_sessionmaker

    while not stop.is_set():
        try:
            async with _system_sessionmaker()() as session, session.begin():
                n = await expire_passes(session)
            if n:
                log.info("Pases caducados: %d con entregas traspasadas", n)
            # Reglas de conservación de builds (pantalla 9 · B)
            from app.routers.oversight import apply_retention

            async with _system_sessionmaker()() as session, session.begin():
                freed = await apply_retention(session)
            if freed:
                log.info("Builds liberadas por las reglas de conservación: %d", freed)
        except Exception:  # noqa: BLE001 - se reintenta en la siguiente vuelta
            log.exception("Fallo al tratar los pases caducados")
        try:
            await asyncio.wait_for(stop.wait(), timeout=every_s)
        except TimeoutError:
            pass


# ---------- Guardián de producción ----------


class RuleIn(BaseModel):
    approvals: int = Field(ge=1, le=2)


async def _rules(session: AsyncSession, studio_id: UUID) -> dict[str, int]:
    return {
        r.action: r.approvals for r in await session.scalars(select(GuardRule).where(GuardRule.studio_id == studio_id))
    }


def _person(u: User) -> dict:
    return {"user_id": u.id, "name": u.display_name, "avatar_url": avatars.url(u)}


@router.get("/v1/studios/{studio_id}/guard")
async def guard(
    membership: Membership = Depends(require("team.view")),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Reglas de aprobación de las acciones críticas y lo que espera ahora mismo una segunda llave."""
    studio_id = membership.studio_id
    stored = await _rules(session, studio_id)
    rows = (
        await session.execute(
            select(Membership, User).join(User, User.id == Membership.user_id).where(Membership.studio_id == studio_id)
        )
    ).all()
    users = {u.id: u for _, u in rows}

    def candidates(action: str, requester: UUID | None) -> list[dict]:
        permission = people.GUARD_BY_KEY[action].approver_permission
        return [
            _person(u)
            for m, u in rows
            if active(m)
            and allowed(permission, m.role, limited=_limited(m))
            and u.id != requester
            and u.external_id != VISITOR_SUB
        ]

    me_can = {
        g.key: allowed(g.approver_permission, membership.role, limited=_limited(membership))
        for g in people.GUARD_ACTIONS
    }
    games = {g.id: g for g in await session.scalars(select(Game).where(Game.studio_id == studio_id))}
    envs = {e.id: e.name for e in await session.scalars(select(Environment).where(Environment.studio_id == studio_id))}
    pending = []
    for r in await session.scalars(
        select(Rollout).where(Rollout.studio_id == studio_id, Rollout.status == "awaiting").order_by(Rollout.created_at)
    ):
        from app.models import Build

        build = await session.get(Build, r.build_id)
        game = games.get(r.game_id)
        pending.append(
            {
                "kind": "deploy",
                "action": "deploys.production",
                "id": r.id,
                "title": "Publicar en producción",
                "detail": f"{game.name if game else '?'} · {build.version if build else '?'} · {r.platform}",
                "platform": r.platform,
                "game_id": r.game_id,
                "game_slug": game.slug if game else None,
                "env": envs.get(r.environment_id),
                "created_at": r.created_at,
                "requested_by": _person(users[r.created_by]) if r.created_by in users else None,
                "approvers": candidates("deploys.production", r.created_by),
                "can_approve": me_can["deploys.production"] and r.created_by != membership.user_id,
            }
        )
    for v in await session.scalars(
        select(ConfigVersion)
        .where(ConfigVersion.studio_id == studio_id, ConfigVersion.status == "pending")
        .order_by(ConfigVersion.created_at)
    ):
        game = games.get(v.game_id)
        pending.append(
            {
                "kind": "config",
                "action": "liveops.critical",
                "id": v.id,
                "title": "Cambio crítico en LiveOps",
                "detail": f"{game.name if game else '?'} · {envs.get(v.environment_id)} · "
                + ", ".join(sorted(v.changes))[:80],
                "platform": None,
                "game_id": v.game_id,
                "game_slug": game.slug if game else None,
                "env": envs.get(v.environment_id),
                "created_at": v.created_at,
                "requested_by": _person(users[v.created_by]) if v.created_by in users else None,
                "approvers": candidates("liveops.critical", v.created_by),
                "can_approve": me_can["liveops.critical"] and v.created_by != membership.user_id,
            }
        )
    return {
        "rules": [
            {
                "action": g.key,
                "label": g.label,
                "description": g.description,
                "approvals": people.approvals_for(g.key, stored),
                "configurable": g.configurable,
                "approver_roles": [ROLE_INFO[r][0] for r in people.approvers(g.key)],
            }
            for g in people.GUARD_ACTIONS
        ],
        "pending": pending,
        "can_edit": allowed("studio.rules", membership.role, limited=_limited(membership)),
    }


@router.put("/v1/studios/{studio_id}/guard/{action}")
async def set_rule(
    action: str,
    body: RuleIn,
    membership: Membership = Depends(require("studio.rules")),
    session: AsyncSession = Depends(get_session),
) -> dict:
    g = people.GUARD_BY_KEY.get(action)
    if g is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Acción desconocida")
    if not g.configurable:
        raise HTTPException(status.HTTP_409_CONFLICT, "Esta regla es fija: la doble llave de lo crítico no se quita")
    rule = await session.get(GuardRule, (membership.studio_id, action))
    before = rule.approvals if rule else g.default
    if before == body.approvals:
        return {"action": action, "approvals": before}
    if rule is None:
        rule = GuardRule(studio_id=membership.studio_id, action=action, approvals=body.approvals)
        session.add(rule)
    rule.approvals, rule.updated_by, rule.updated_at = body.approvals, membership.user_id, datetime.now(UTC)
    await session.flush()
    await audit.record(
        session,
        studio_id=membership.studio_id,
        actor_id=membership.user_id,
        action="guard.rule_changed",
        resource_type="guard_rule",
        data={"action": action, "label": g.label, "from": before, "to": body.approvals},
    )
    return {"action": action, "approvals": body.approvals}


# ---------- Almacenamiento ----------

_STORAGE_CACHE: dict[UUID, tuple[float, dict]] = {}
STORAGE_TTL_S = 60


def _category(key: str) -> str:
    if "/builds/" in key:
        return "builds"
    if "/assets/" in key:
        return "assets"
    if key.endswith("/voice"):
        return "audio"
    if "/reports/" in key:
        return "qa"
    return "other"


CATEGORY_LABELS = {
    "builds": "Builds",
    "assets": "Assets",
    "audio": "Audio (notas de voz)",
    "qa": "Repeticiones de QA",
    "other": "Otros",
}


@router.get("/v1/studios/{studio_id}/storage")
async def storage_usage(membership: Membership = Depends(require("team.view"))) -> dict:
    """Lo que ocupa el estudio en el almacenamiento, medido de verdad (listado del bucket, un minuto en caché)."""
    cached = _STORAGE_CACHE.get(membership.studio_id)
    if cached and time.monotonic() - cached[0] < STORAGE_TTL_S:
        return cached[1]
    prefix = f"studios/{membership.studio_id}/"

    def measure() -> dict[str, int]:
        totals = dict.fromkeys(CATEGORY_LABELS, 0)
        for key, size in get_storage().sizes(prefix):
            totals[_category(key)] += size
        return totals

    totals = await anyio.to_thread.run_sync(measure)
    used = sum(totals.values())
    out = {
        "used_bytes": used,
        "quota_bytes": int(settings.studio_quota_gb * 1024**3),
        "by_type": [
            {"key": k, "label": CATEGORY_LABELS[k], "bytes": n} for k, n in totals.items() if n or k != "other"
        ],
        "measured_at": datetime.now(UTC),
    }
    _STORAGE_CACHE[membership.studio_id] = (time.monotonic(), out)
    return out


# ---------- Conexiones ----------

_CONN_CACHE: tuple[float, list] | None = None
CONNECTIONS_TTL_S = 30


async def _http(url: str) -> None:
    async with httpx.AsyncClient(timeout=settings.check_timeout_s) as client:
        response = await client.get(url)
        if response.status_code >= 500:
            response.raise_for_status()


async def _smtp() -> None:
    _, writer = await asyncio.open_connection(settings.smtp_host, settings.smtp_port)
    writer.close()
    await writer.wait_closed()


def connection_checks() -> list[dict]:
    """Las conexiones de las que depende GMS y qué deja de funcionar si cae cada una."""
    ai = settings.ai_worker_url.rstrip("/") + "/health"
    return [
        {
            "key": "identidad",
            "label": "Identidad (Keycloak)",
            "breaks": "Nadie puede iniciar sesión ni registrarse",
            "check": (lambda: _http(settings.keycloak_health_url)) if settings.keycloak_health_url else None,
        },
        {
            "key": "almacenamiento",
            "label": "Almacenamiento (RustFS)",
            "breaks": "No se suben ni descargan builds, modelos ni repeticiones",
            "check": health.check_storage,
        },
        {
            "key": "correo",
            "label": "Correo (SMTP)",
            "breaks": "Las invitaciones solo se comparten con su enlace y no llegan los correos de acceso",
            "check": _smtp if mailer.enabled() else None,
        },
        {
            "key": "ia",
            "label": "IA local (Whisper y CLIP)",
            "breaks": "Las notas de voz no se transcriben y el museo no busca por texto",
            "check": lambda: _http(ai),
        },
        {
            "key": "trazas",
            "label": "Trazas (Jaeger)",
            "breaks": "Las trazas no se guardan (el resto funciona igual)",
            "check": (lambda: _http(settings.jaeger_health_url)) if settings.jaeger_health_url else None,
        },
    ]


async def _probe(item: dict) -> dict:
    out = {k: item[k] for k in ("key", "label", "breaks")}
    if item["check"] is None:
        return {**out, "state": "off", "ms": None}
    start = time.perf_counter()
    try:
        await asyncio.wait_for(item["check"](), timeout=settings.check_timeout_s)
        state = "ok"
    except Exception:  # noqa: BLE001 - cualquier fallo es «caída»
        state = "down"
    return {**out, "state": state, "ms": round((time.perf_counter() - start) * 1000)}


@router.get("/v1/studios/{studio_id}/connections")
async def connections(membership: Membership = Depends(require("team.view"))) -> dict:
    """Estado real de cada conexión (comprobado ahora, 30 s en caché). Sin integración no se pinta «Conectado»."""
    global _CONN_CACHE
    if _CONN_CACHE is None or time.monotonic() - _CONN_CACHE[0] > CONNECTIONS_TTL_S:
        results = await asyncio.gather(*(_probe(i) for i in connection_checks()))
        _CONN_CACHE = (time.monotonic(), list(results))
    return {"connections": _CONN_CACHE[1], "host": urlparse(settings.public_url).hostname}
