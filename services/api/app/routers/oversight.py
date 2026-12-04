"""Supervisión del estudio (pantalla 9 · B, bloque 6.5): simulacro de cuenta comprometida, recibos de aprobación,
desviaciones de los accesos acordados, reglas de conservación y simulador de limpieza del almacenamiento."""

import hashlib
import json
import logging
from datetime import UTC, datetime
from uuid import UUID

import anyio
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import audit, avatars, oversight
from app.auth import active, require
from app.db import get_session
from app.demo import DEMO_SLUG
from app.models import (
    AccessAgreement,
    Asset,
    AssetVersion,
    AuditEntry,
    Build,
    ConfigVersion,
    Environment,
    Game,
    GuardRule,
    Membership,
    Release,
    RetentionRule,
    Rollout,
    Studio,
    User,
)
from app.routers.access import _STORAGE_CACHE
from app.storage import get_storage

router = APIRouter(tags=["Equipo"])
log = logging.getLogger("gms.oversight")


async def _rules(session: AsyncSession, studio_id: UUID) -> dict[str, int]:
    rows = await session.scalars(select(GuardRule).where(GuardRule.studio_id == studio_id))
    return {r.action: r.approvals for r in rows}


async def _game_names(session: AsyncSession, studio_id: UUID) -> dict[UUID, str]:
    rows = await session.execute(select(Game.id, Game.name).where(Game.studio_id == studio_id))
    return {gid: name for gid, name in rows}


def _person(u: User | None) -> dict | None:
    return {"user_id": u.id, "name": u.display_name, "avatar_url": avatars.url(u)} if u else None


# ---------- Simulacro ----------


@router.get("/v1/studios/{studio_id}/drill/{user_id}")
async def drill(
    user_id: UUID,
    membership: Membership = Depends(require("team.view")),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Simulacro de cuenta comprometida: qué alcanzaría esta cuenta sola. No cambia nada ni deja rastro."""
    target = await session.scalar(
        select(Membership).where(Membership.studio_id == membership.studio_id, Membership.user_id == user_id)
    )
    if target is None or not active(target):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Esa persona no está en el estudio")
    user = await session.get(User, user_id)
    names = await _game_names(session, membership.studio_id)
    games = [names.get(g, "¿juego borrado?") for g in target.game_ids] if target.game_ids else None
    result = oversight.drill(
        target.role,
        limited=target.game_ids is not None,
        games=games,
        approvals=await _rules(session, membership.studio_id),
    )
    return {**result, "person": _person(user), "title": target.title}


# ---------- Recibos de aprobación ----------


def _values_hash(values: dict) -> str:
    return hashlib.sha256(json.dumps(values, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


@router.get("/v1/studios/{studio_id}/receipts")
async def receipts(
    membership: Membership = Depends(require("audit.view")),
    session: AsyncSession = Depends(get_session),
    limit: int = Query(default=20, ge=1, le=100),
) -> list[dict]:
    """Cada aprobación ligada a la versión exacta que se aprobó (su huella). Si después cambió, el recibo lo dice: lo
    aprobado ya no es lo que hay y hace falta aprobar otra vez."""
    entries = (
        await session.scalars(
            select(AuditEntry)
            .where(
                AuditEntry.studio_id == membership.studio_id,
                or_(
                    AuditEntry.action.in_(("deploy.approved", "config.approved")),
                    (AuditEntry.action == "asset.review_status_changed") & (AuditEntry.data["to"].astext == "approved"),
                ),
            )
            .order_by(AuditEntry.seq.desc())
            .limit(limit)
        )
    ).all()
    users = {u.id: u for u in await session.scalars(select(User).where(User.id.in_({e.actor_id for e in entries})))}
    names = await _game_names(session, membership.studio_id)
    out = []
    for e in entries:
        item = {
            "seq": e.seq,
            "action": e.action,
            "approved_by": _person(users.get(e.actor_id)),
            "approved_at": e.created_at,
        }
        if e.action == "deploy.approved":
            rollout = await session.get(Rollout, e.resource_id) if e.resource_id else None
            build = await session.get(Build, rollout.build_id) if rollout else None
            if rollout is None or build is None:
                continue
            env = await session.get(Environment, rollout.environment_id)
            release = await session.get(Release, (rollout.environment_id, rollout.platform))
            fingerprint = e.data.get("sha256") or build.sha256
            if e.data.get("sha256") and e.data["sha256"] != build.sha256:
                state, text = "mismatch", "La build no es la que se aprobó"
            elif rollout.status in ("rolled_back", "cancelled"):
                state, text = "superseded", "Revertido"
            elif rollout.status in ("running", "paused"):
                state, text = "valid", "En curso con la build aprobada"
            elif release is not None and release.build_id == build.id:
                state, text = "valid", "Publicada: es la build aprobada"
            else:
                state, text = "superseded", "Sustituida por otra build"
            item |= {
                "kind": "deploy",
                "title": f"{names.get(build.game_id, '¿juego?')} {build.version or f'#{build.number}'} · "
                f"{build.platform} · {env.name if env else '?'}",
                "fingerprint": f"sha256 {fingerprint[:12]}",
                "state": state,
                "state_text": text,
            }
        elif e.action == "config.approved":
            version = await session.get(ConfigVersion, e.resource_id) if e.resource_id else None
            if version is None:
                continue
            env = await session.get(Environment, version.environment_id)
            if version.status == "active":
                state, text = "valid", "Es la configuración activa"
            else:
                newer = await session.scalar(
                    select(ConfigVersion.number)
                    .where(ConfigVersion.environment_id == version.environment_id, ConfigVersion.status == "active")
                    .limit(1)
                )
                state, text = "superseded", f"Sustituida por la v{newer}" if newer else "Ya no está activa"
            item |= {
                "kind": "config",
                "title": f"{names.get(version.game_id, '¿juego?')} · config v{version.number} · "
                f"{env.name if env else '?'}",
                "fingerprint": f"sha256 {_values_hash(version.values)[:12]}",
                "state": state,
                "state_text": text,
            }
        else:
            asset = await session.get(Asset, e.resource_id) if e.resource_id else None
            if asset is None:
                continue
            number = e.data.get("version")
            sha = await session.scalar(
                select(AssetVersion.sha256).where(AssetVersion.asset_id == asset.id, AssetVersion.number == number)
            )
            if asset.current_version == number and asset.review_status == "approved":
                state, text = "valid", "Es la versión vigente"
            elif asset.current_version != number:
                state, text = "expired", f"Subieron la v{asset.current_version}: hay que aprobarla de nuevo"
            else:
                state, text = "expired", "Volvió a revisión"
            item |= {
                "kind": "asset",
                "title": f"{asset.name} v{number}",
                "fingerprint": f"sha256 {sha[:12]}" if sha else "sin huella",
                "state": state,
                "state_text": text,
            }
        out.append(item)
    return out


# ---------- Desviaciones de los accesos acordados ----------


async def _current_snapshot(session: AsyncSession, studio_id: UUID) -> dict:
    rows = await session.execute(
        select(Membership, User).join(User, User.id == Membership.user_id).where(Membership.studio_id == studio_id)
    )
    now = datetime.now(UTC)
    members = [
        {
            "user_id": m.user_id,
            "name": u.display_name,
            "role": m.role,
            "game_ids": m.game_ids,
            "expires_at": m.expires_at,
        }
        for m, u in rows
        if active(m, now)
    ]
    return oversight.snapshot(members, await _rules(session, studio_id))


@router.get("/v1/studios/{studio_id}/access-drift")
async def access_drift(
    membership: Membership = Depends(require("team.manage")),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Lo que cambió en los accesos desde la última foto acordada (roles, pases, reglas del guardián)."""
    agreement = await session.get(AccessAgreement, membership.studio_id)
    if agreement is None:
        return {"agreed_at": None, "agreed_by": None, "items": [], "wider": 0}
    items = oversight.drift(agreement.snapshot, await _current_snapshot(session, membership.studio_id))
    by = await session.get(User, agreement.agreed_by) if agreement.agreed_by else None
    return {
        "agreed_at": agreement.agreed_at,
        "agreed_by": _person(by),
        "items": items,
        "wider": sum(1 for i in items if i["wider"]),
    }


@router.post("/v1/studios/{studio_id}/access-agreement")
async def agree_access(
    membership: Membership = Depends(require("studio.rules")),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Da por buenos los accesos de ahora: la foto nueva es la referencia de las desviaciones."""
    snapshot = await _current_snapshot(session, membership.studio_id)
    agreement = await session.get(AccessAgreement, membership.studio_id)
    accepted = oversight.drift(agreement.snapshot, snapshot) if agreement else []
    if agreement is None:
        agreement = AccessAgreement(studio_id=membership.studio_id, snapshot=snapshot)
        session.add(agreement)
    agreement.snapshot, agreement.agreed_by, agreement.agreed_at = snapshot, membership.user_id, datetime.now(UTC)
    await session.flush()
    await audit.record(
        session,
        studio_id=membership.studio_id,
        actor_id=membership.user_id,
        action="access.agreed",
        resource_type="studio",
        resource_id=membership.studio_id,
        data={"members": len(snapshot["members"]), "accepted": [i["text"] for i in accepted]},
    )
    return {"agreed_at": agreement.agreed_at, "accepted": len(accepted)}


# ---------- Conservación de builds y simulador de limpieza ----------


async def _cleanup(session: AsyncSession, studio_id: UUID, keep: int) -> list[Build]:
    builds = (await session.scalars(select(Build).where(Build.studio_id == studio_id))).all()
    protected = set(await session.scalars(select(Release.build_id).where(Release.studio_id == studio_id)))
    live = await session.execute(
        select(Rollout.build_id, Rollout.baseline_build_id).where(
            Rollout.studio_id == studio_id, Rollout.status.in_(("awaiting", "running", "paused"))
        )
    )
    for build_id, baseline in live:
        protected |= {build_id, baseline} - {None}
    by_id = {b.id: b for b in builds}
    plan = oversight.cleanup_plan(
        [oversight.StoredBuild(b.id, b.game_id, b.platform, b.number, b.size_bytes, b.status) for b in builds],
        keep,
        protected,
    )
    return [by_id[p.id] for p in plan]


class RetentionIn(BaseModel):
    keep_builds: int | None = Field(default=None, ge=1, le=100, description="null = conservarlas todas")


@router.get("/v1/studios/{studio_id}/retention")
async def retention(
    membership: Membership = Depends(require("team.view")),
    session: AsyncSession = Depends(get_session),
    keep: int | None = Query(default=None, ge=1, le=100, description="Simular otra cifra"),
) -> dict:
    """La regla de conservación y su simulador: cuánto se liberaría conservando `keep` builds por juego y plataforma
    (no borra nada)."""
    rule = await session.get(RetentionRule, membership.studio_id)
    simulate = keep or (rule.keep_builds if rule else 5)
    plan = await _cleanup(session, membership.studio_id, simulate)
    names = await _game_names(session, membership.studio_id)
    return {
        "keep_builds": rule.keep_builds if rule else None,
        "simulated_keep": simulate,
        "frees_bytes": sum(b.size_bytes for b in plan),
        "builds": [
            {
                "id": b.id,
                "game": names.get(b.game_id, "¿juego?"),
                "platform": b.platform,
                "number": b.number,
                "version": b.version,
                "size_bytes": b.size_bytes,
            }
            for b in plan[:50]
        ],
        "count": len(plan),
    }


@router.put("/v1/studios/{studio_id}/retention")
async def set_retention(
    body: RetentionIn,
    membership: Membership = Depends(require("studio.edit")),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Guarda la regla. Se aplica sola cada pocos minutos (y con «Liberar ahora»)."""
    rule = await session.get(RetentionRule, membership.studio_id)
    before = rule.keep_builds if rule else None
    if before == body.keep_builds:
        return {"keep_builds": before}
    if body.keep_builds is None:
        await session.delete(rule)
    else:
        if rule is None:
            rule = RetentionRule(studio_id=membership.studio_id, keep_builds=body.keep_builds)
            session.add(rule)
        rule.keep_builds, rule.updated_by, rule.updated_at = body.keep_builds, membership.user_id, datetime.now(UTC)
    await session.flush()
    await audit.record(
        session,
        studio_id=membership.studio_id,
        actor_id=membership.user_id,
        action="retention.changed",
        resource_type="studio",
        resource_id=membership.studio_id,
        data={"from": before, "to": body.keep_builds},
    )
    return {"keep_builds": body.keep_builds}


async def purge(session: AsyncSession, studio_id: UUID, keep: int, actor_id: UUID | None) -> dict:
    """Libera las builds que sobran: borra sus archivos y las marca `purged` (siguen en el historial y la crónica)."""
    plan = await _cleanup(session, studio_id, keep)
    if not plan:
        return {"count": 0, "freed_bytes": 0}
    keys = [b.object_key for b in plan]
    await anyio.to_thread.run_sync(get_storage().delete_objects, keys)
    now = datetime.now(UTC)
    for b in plan:
        b.status, b.purged_at = "purged", now
    freed = sum(b.size_bytes for b in plan)
    await session.flush()
    await audit.record(
        session,
        studio_id=studio_id,
        actor_id=actor_id,
        action="storage.cleaned",
        resource_type="studio",
        resource_id=studio_id,
        data={"keep": keep, "count": len(plan), "freed_bytes": freed, "builds": [str(b.id) for b in plan[:100]]},
    )
    _STORAGE_CACHE.pop(studio_id, None)
    return {"count": len(plan), "freed_bytes": freed}


class CleanupIn(BaseModel):
    keep_builds: int = Field(ge=1, le=100)


@router.post("/v1/studios/{studio_id}/storage/cleanup")
async def cleanup_now(
    body: CleanupIn,
    membership: Membership = Depends(require("studio.edit")),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """«Liberar ahora»: aplica la cifra elegida en el simulador. Lo publicado y lo que se despliega no se toca."""
    studio = await session.get(Studio, membership.studio_id)
    if studio is not None and studio.slug == DEMO_SLUG:
        raise HTTPException(status.HTTP_409_CONFLICT, "En la demo la limpieza solo se simula: no se borra nada")
    return await purge(session, membership.studio_id, body.keep_builds, membership.user_id)


async def apply_retention(session: AsyncSession) -> int:
    """Tarea de fondo: aplica la regla de cada estudio que la tenga (menos la demo, que solo simula)."""
    total = 0
    rows = await session.execute(
        select(RetentionRule.studio_id, RetentionRule.keep_builds)
        .join(Studio, Studio.id == RetentionRule.studio_id)
        .where(Studio.slug != DEMO_SLUG)
    )
    for studio_id, keep in rows.all():
        total += (await purge(session, studio_id, keep, None))["count"]
    return total
