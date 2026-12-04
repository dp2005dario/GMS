"""Crónica del estudio: registro de acciones encadenado con hashes.

Cada entrada guarda el hash de la anterior. Si alguien modifica o borra una entrada pasada
directamente en la base de datos, la cadena deja de cuadrar y `verify_chain` dice dónde.
Además, el rol de la aplicación no tiene permiso de UPDATE ni DELETE sobre la tabla.
"""

import hashlib
import json
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AuditEntry, PermissionUse, Studio
from app.permissions import ACTION_PERMISSION

GENESIS = "0" * 64


async def note_use(session: AsyncSession, *, studio_id: UUID, actor_id: UUID | None, action: str, at: datetime) -> None:
    """Anota que esta persona usó el permiso de la acción (para «Limpieza de permisos»).

    Solo se guarda la fecha del último uso de cada permiso.
    """
    permission = ACTION_PERMISSION.get(action)
    if actor_id is None or permission is None:
        return
    stmt = insert(PermissionUse).values(studio_id=studio_id, user_id=actor_id, permission=permission, last_used_at=at)
    await session.execute(
        stmt.on_conflict_do_update(
            index_elements=["studio_id", "user_id", "permission"],
            set_={"last_used_at": func.greatest(PermissionUse.last_used_at, stmt.excluded.last_used_at)},
        )
    )


def compute_hash(
    *,
    studio_id: UUID,
    seq: int,
    actor_id: UUID | None,
    action: str,
    resource_type: str,
    resource_id: UUID | None,
    data: dict,
    created_at: datetime,
    prev_hash: str,
) -> str:
    payload = {
        "studio_id": str(studio_id),
        "seq": seq,
        "actor_id": str(actor_id) if actor_id else None,
        "action": action,
        "resource_type": resource_type,
        "resource_id": str(resource_id) if resource_id else None,
        "data": data,
        "created_at": created_at.astimezone(UTC).isoformat(),
        "prev_hash": prev_hash,
    }
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode()).hexdigest()


async def record(
    session: AsyncSession,
    *,
    studio_id: UUID,
    actor_id: UUID | None,
    action: str,
    resource_type: str,
    resource_id: UUID | None = None,
    data: dict | None = None,
) -> AuditEntry:
    # Bloquea la fila del estudio: dos acciones simultáneas no pueden coger el mismo número.
    await session.execute(select(Studio.id).where(Studio.id == studio_id).with_for_update())
    last = await session.scalar(
        select(AuditEntry).where(AuditEntry.studio_id == studio_id).order_by(AuditEntry.seq.desc()).limit(1)
    )
    seq = last.seq + 1 if last else 1
    prev_hash = last.hash if last else GENESIS
    data = data or {}
    created_at = datetime.now(UTC)
    entry = AuditEntry(
        studio_id=studio_id,
        seq=seq,
        actor_id=actor_id,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        data=data,
        created_at=created_at,
        prev_hash=prev_hash,
        hash=compute_hash(
            studio_id=studio_id,
            seq=seq,
            actor_id=actor_id,
            action=action,
            resource_type=resource_type,
            resource_id=resource_id,
            data=data,
            created_at=created_at,
            prev_hash=prev_hash,
        ),
    )
    session.add(entry)
    await session.flush()
    await note_use(session, studio_id=studio_id, actor_id=actor_id, action=action, at=created_at)
    from app import events  # import local: events no depende de audit

    await events.emit(
        session,
        studio_id=studio_id,
        event_type=action,
        resource_type=resource_type,
        resource_id=resource_id,
        payload={**data, "actor_id": str(actor_id) if actor_id else None, "seq": seq},
    )
    return entry


async def verify_chain(session: AsyncSession, studio_id: UUID) -> dict:
    entries = (
        await session.scalars(select(AuditEntry).where(AuditEntry.studio_id == studio_id).order_by(AuditEntry.seq))
    ).all()
    expected_prev = GENESIS
    for expected_seq, entry in enumerate(entries, start=1):
        recomputed = compute_hash(
            studio_id=entry.studio_id,
            seq=entry.seq,
            actor_id=entry.actor_id,
            action=entry.action,
            resource_type=entry.resource_type,
            resource_id=entry.resource_id,
            data=entry.data,
            created_at=entry.created_at,
            prev_hash=entry.prev_hash,
        )
        if entry.seq != expected_seq or entry.prev_hash != expected_prev or entry.hash != recomputed:
            return {"ok": False, "entries": len(entries), "broken_at": expected_seq}
        expected_prev = entry.hash
    return {"ok": True, "entries": len(entries), "broken_at": None, "head": expected_prev}
