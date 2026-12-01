from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app import audit
from app.auth import current_user, require_role, studio_member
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
async def rename_studio(
    body: StudioUpdate,
    membership: Membership = Depends(require_role("owner", "admin")),
    session: AsyncSession = Depends(get_session),
) -> StudioOut:
    """Cambia el nombre visible. El identificador (slug) no cambia: lo usan enlaces y gms.yaml."""
    studio = await session.get(Studio, membership.studio_id)
    previous = studio.name
    studio.name = body.name
    await audit.record(
        session,
        studio_id=studio.id,
        actor_id=membership.user_id,
        action="studio.renamed",
        resource_type="studio",
        resource_id=studio.id,
        data={"from": previous, "to": body.name},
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
