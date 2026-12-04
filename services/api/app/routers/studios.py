import json
from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app import audit, events
from app.auth import active, current_user, member_from_token, oauth2, require
from app.db import get_session, get_sessionmaker, set_context
from app.ids import uuid7
from app.models import AuditEntry, Game, Membership, Studio, User
from app.routers.team import visible_to_pass
from app.schemas import AuditEntryOut, ChainVerification, StudioCreate, StudioOut, StudioUpdate, slugify

router = APIRouter(prefix="/v1/studios", tags=["Estudios"])


@router.post("", response_model=StudioOut, status_code=status.HTTP_201_CREATED)
async def create_studio(
    body: StudioCreate,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
) -> StudioOut:
    studio_id = uuid7()
    slug = body.slug or slugify(body.name)
    if len(slug) < 3:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "El nombre necesita al menos 3 letras o números")
    await set_context(session, user_id=user.id, studio_id=studio_id)
    studio = Studio(id=studio_id, name=body.name, slug=slug)
    session.add(studio)
    try:
        await session.flush()
    except IntegrityError:
        raise HTTPException(status.HTTP_409_CONFLICT, f"El identificador «{slug}» ya está en uso") from None
    session.add(Membership(studio_id=studio_id, user_id=user.id, role="owner"))
    await audit.record(
        session,
        studio_id=studio_id,
        actor_id=user.id,
        action="studio.created",
        resource_type="studio",
        resource_id=studio_id,
        data={"name": body.name, "slug": slug},
    )
    await session.refresh(studio)
    return StudioOut.model_validate(studio).model_copy(update={"role": "owner"})


@router.get("", response_model=list[StudioOut])
async def list_my_studios(
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
) -> list[StudioOut]:
    # Sin filtro por estudio: las políticas RLS solo devuelven aquellos de los que eres miembro
    # (y un pase caducado ya no cuenta).
    rows = await session.execute(
        select(Studio, Membership)
        .join(Membership, Membership.studio_id == Studio.id)
        .where(Membership.user_id == user.id)
        .order_by(Studio.created_at)
    )
    return [
        StudioOut.model_validate(s).model_copy(
            update={"role": m.role, "access_until": m.expires_at, "game_ids": m.game_ids}
        )
        for s, m in rows
        if active(m)
    ]


@router.patch("/{studio_id}", response_model=StudioOut)
async def update_studio(
    body: StudioUpdate,
    membership: Membership = Depends(require("studio.edit")),
    session: AsyncSession = Depends(get_session),
) -> StudioOut:
    """Cambia el nombre visible o el identificador. Los gms.yaml no se rompen: guardan el id."""
    studio = await session.get(Studio, membership.studio_id)
    changes: dict[str, dict[str, str]] = {}
    if body.name and body.name != studio.name:
        changes["name"] = {"from": studio.name, "to": body.name}
        studio.name = body.name
    if body.slug and body.slug != studio.slug:
        changes["slug"] = {"from": studio.slug, "to": body.slug}
        studio.slug = body.slug
    if not changes:
        return StudioOut.model_validate(studio).model_copy(update={"role": membership.role})
    try:
        await session.flush()
    except IntegrityError:
        raise HTTPException(status.HTTP_409_CONFLICT, f"El identificador «{body.slug}» ya está en uso") from None
    await audit.record(
        session,
        studio_id=studio.id,
        actor_id=membership.user_id,
        action="studio.updated",
        resource_type="studio",
        resource_id=studio.id,
        data=changes,
    )
    return StudioOut.model_validate(studio).model_copy(update={"role": membership.role})


@router.get("/{studio_id}/audit", response_model=list[AuditEntryOut])
async def list_audit(
    membership: Membership = Depends(require("audit.view")),
    session: AsyncSession = Depends(get_session),
    limit: int = Query(default=50, ge=1, le=200),
    before: int | None = Query(default=None, ge=1, description="Solo entradas anteriores a este número (paginación)"),
    action: str | None = Query(default=None, max_length=60, description="Prefijo de la acción: «member.», «deploy.»…"),
    actor_id: UUID | None = Query(default=None, description="Solo lo que hizo esta persona"),
    resource_type: str | None = Query(default=None, max_length=30),
) -> list[dict]:
    """La crónica, de lo más reciente a lo más antiguo, filtrable por acción, persona y tipo de recurso."""
    query = (
        select(AuditEntry, User.display_name)
        .outerjoin(User, User.id == AuditEntry.actor_id)
        .where(AuditEntry.studio_id == membership.studio_id)
    )
    if before is not None:
        query = query.where(AuditEntry.seq < before)
    if action:
        query = query.where(AuditEntry.action.startswith(action, autoescape=True))
    if actor_id is not None:
        query = query.where(AuditEntry.actor_id == actor_id)
    if resource_type:
        query = query.where(AuditEntry.resource_type == resource_type)
    rows = await session.execute(query.order_by(AuditEntry.seq.desc()).limit(limit))
    return [
        AuditEntryOut.model_validate(entry).model_copy(update={"actor_name": name}).model_dump() for entry, name in rows
    ]


@router.get("/{studio_id}/audit/verify", response_model=ChainVerification)
async def verify_audit(
    membership: Membership = Depends(require("audit.verify")),
    session: AsyncSession = Depends(get_session),
) -> dict:
    return await audit.verify_chain(session, membership.studio_id)


@router.get("/{studio_id}/events", response_class=StreamingResponse)
async def studio_events(studio_id: UUID, token: str | None = Depends(oauth2)) -> StreamingResponse:
    """Eventos del estudio en tiempo real (Server-Sent Events): builds, juegos, cambios…"""
    membership = await member_from_token(token, studio_id)
    if membership is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Estudio no encontrado")
    # Un pase por juegos solo recibe los eventos de sus juegos
    ids = slugs = None
    if membership.game_ids is not None:
        ids = {str(g) for g in membership.game_ids}
        async with get_sessionmaker()() as session, session.begin():
            await set_context(session, studio_id=studio_id)
            slugs = set(await session.scalars(select(Game.slug).where(Game.id.in_(membership.game_ids))))
    until = membership.expires_at

    async def stream():
        yield "retry: 3000\n\n"
        async for event in events.stream_for_studio(studio_id):
            if until is not None and datetime.now(UTC) >= until:
                # El pase ha caducado: se avisa y se corta el flujo
                yield 'event: access.expired\ndata: {"type": "access.expired"}\n\n'
                return
            if event["type"] == "ping":
                yield ": ping\n\n"  # mantiene viva la conexión a través de proxies
            elif ids is None or visible_to_pass(event, ids, slugs):
                yield f"event: {event['type']}\ndata: {json.dumps(event, ensure_ascii=False)}\n\n"

    headers = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
    return StreamingResponse(stream(), media_type="text/event-stream", headers=headers)
