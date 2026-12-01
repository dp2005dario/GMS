import json
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app import audit, events
from app.auth import current_user, member_from_token, oauth2, require_role, studio_member
from app.db import get_session, set_context
from app.ids import uuid7
from app.models import AuditEntry, Membership, Studio, User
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
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "El nombre necesita al menos 3 letras o números"
        )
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
    # Sin filtro por estudio: las políticas RLS solo devuelven aquellos de los que eres miembro.
    rows = await session.execute(
        select(Studio, Membership.role)
        .join(Membership, Membership.studio_id == Studio.id)
        .where(Membership.user_id == user.id)
        .order_by(Studio.created_at)
    )
    return [StudioOut.model_validate(s).model_copy(update={"role": role}) for s, role in rows]


@router.patch("/{studio_id}", response_model=StudioOut)
async def update_studio(
    body: StudioUpdate,
    membership: Membership = Depends(require_role("owner", "admin")),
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
        raise HTTPException(
            status.HTTP_409_CONFLICT, f"El identificador «{body.slug}» ya está en uso"
        ) from None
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
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
    limit: int = 50,
) -> list[AuditEntry]:
    result = await session.scalars(
        select(AuditEntry)
        .where(AuditEntry.studio_id == membership.studio_id)
        .order_by(AuditEntry.seq.desc())
        .limit(min(max(limit, 1), 200))
    )
    return list(result)


@router.get("/{studio_id}/audit/verify", response_model=ChainVerification)
async def verify_audit(
    membership: Membership = Depends(require_role("owner", "admin")),
    session: AsyncSession = Depends(get_session),
) -> dict:
    return await audit.verify_chain(session, membership.studio_id)


@router.get("/{studio_id}/events", response_class=StreamingResponse)
async def studio_events(studio_id: UUID, token: str | None = Depends(oauth2)) -> StreamingResponse:
    """Eventos del estudio en tiempo real (Server-Sent Events): builds, juegos, cambios…"""
    if not await member_from_token(token, studio_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Estudio no encontrado")

    async def stream():
        yield "retry: 3000\n\n"
        async for event in events.stream_for_studio(studio_id):
            if event["type"] == "ping":
                yield ": ping\n\n"  # mantiene viva la conexión a través de proxies
            else:
                yield f"event: {event['type']}\ndata: {json.dumps(event, ensure_ascii=False)}\n\n"

    headers = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
    return StreamingResponse(stream(), media_type="text/event-stream", headers=headers)
