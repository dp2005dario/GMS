"""Mi perfil: quién soy, mi foto y «Borrar mi cuenta». Y las fotos de perfil de todo el mundo, que sirve la API."""

import re
from datetime import datetime
from uuid import UUID

import anyio
import jwt
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app import accounts, avatars
from app.auth import current_user, decode_token, oauth2, unauthorized
from app.db import get_session
from app.demo import VISITOR_SUB, _system_sessionmaker
from app.models import User
from app.storage import get_storage

router = APIRouter(tags=["Mi perfil"])

KEY = re.compile(r"^[A-Za-z0-9_-]{10,40}$")


class MeOut(BaseModel):
    id: UUID
    email: str
    display_name: str
    avatar_url: str | None
    # provider (la del proveedor) | upload (subida) | none (quitada) | null (nunca tuvo)
    avatar_source: str | None
    # El visitante de la demo es una cuenta compartida: no sube fotos ni se borra
    demo: bool
    created_at: datetime


class StudioRef(BaseModel):
    id: UUID
    name: str


class DeletionPlan(BaseModel):
    studios_deleted: list[StudioRef]
    studios_left: list[StudioRef]
    blockers: list[StudioRef]


def me_out(user: User) -> dict:
    return {
        "id": user.id,
        "email": user.email,
        "display_name": user.display_name,
        "avatar_url": avatars.url(user),
        "avatar_source": user.avatar_source,
        "demo": user.external_id == VISITOR_SUB,
        "created_at": user.created_at,
    }


def _not_visitor(user: User) -> None:
    if user.external_id == VISITOR_SUB:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, "En la demo la cuenta es compartida: crea tu estudio para tener tu propia foto"
        )


@router.get("/v1/me", response_model=MeOut, tags=["Sistema"])
async def me(user: User = Depends(current_user)) -> dict:
    return me_out(user)


@router.put("/v1/me/avatar", response_model=MeOut)
async def upload_avatar(
    request: Request,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Sube una foto (el cuerpo es la imagen: PNG, JPEG, WebP o GIF, hasta 5 MB). Se guarda recortada a 256 px."""
    _not_visitor(user)
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > avatars.MAX_BYTES:
            raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "La imagen pesa más de 5 MB")
    if not body:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Falta la imagen")
    try:
        webp = await anyio.to_thread.run_sync(avatars.process, bytes(body))
    except avatars.AvatarError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None
    await anyio.to_thread.run_sync(avatars.store, get_storage(), user, webp, "upload")
    await session.flush()
    return me_out(user)


@router.delete("/v1/me/avatar", response_model=MeOut)
async def delete_avatar(user: User = Depends(current_user), session: AsyncSession = Depends(get_session)) -> dict:
    """Quita la foto: quedan las iniciales, y la del proveedor ya no se vuelve a importar."""
    _not_visitor(user)
    await anyio.to_thread.run_sync(avatars.remove, get_storage(), user)
    await session.flush()
    return me_out(user)


@router.get("/v1/avatars/{key}.webp", tags=["Sistema"], include_in_schema=False)
async def avatar(key: str) -> Response:
    """La foto de perfil. Pública por su clave aleatoria (las <img> no envían el token) y en caché para siempre."""
    if not KEY.match(key):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No existe esa foto")
    content = await anyio.to_thread.run_sync(get_storage().get_object, avatars.object_key(key))
    if content is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No existe esa foto")
    return Response(
        content,
        media_type="image/webp",
        headers={"Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff"},
    )


# ---------- Borrar mi cuenta ----------
# Con la sesión del propietario de la base: hay que poder ver a los demás miembros de cada estudio y, si no queda
# nadie más, borrar el estudio entero (crónica incluida). Por eso no se usa `current_user` (otra transacción).


async def _subject(token: str | None = Depends(oauth2)) -> str:
    if not token:
        raise unauthorized("Inicia sesión para continuar")
    try:
        claims = await decode_token(token)
    except (jwt.PyJWTError, jwt.PyJWKClientError):
        raise unauthorized("Sesión no válida o caducada") from None
    if claims["sub"] == VISITOR_SUB:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "La cuenta del visitante de la demo no se puede borrar")
    return claims["sub"]


@router.get("/v1/me/deletion", response_model=DeletionPlan)
async def deletion_plan(subject: str = Depends(_subject)) -> dict:
    """Qué pasaría al borrar la cuenta (para enseñarlo antes de confirmar)."""
    async with _system_sessionmaker()() as session, session.begin():
        user = await accounts.find(session, subject)
        if user is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "No hay ninguna cuenta con esta sesión")
        return accounts.plan_out(await accounts.plan(session, user))


@router.delete("/v1/me", status_code=status.HTTP_204_NO_CONTENT)
async def delete_account(subject: str = Depends(_subject)) -> None:
    """Borra la cuenta. Los estudios donde no queda nadie más se borran con ella. 409 si es el último propietario."""
    async with _system_sessionmaker()() as session, session.begin():
        user = await accounts.find(session, subject)
        if user is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "No hay ninguna cuenta con esta sesión")
        plan = await accounts.plan(session, user)
        if plan["blockers"]:
            raise HTTPException(status.HTTP_409_CONFLICT, accounts.blocker_message(plan["blockers"]))
        await accounts.delete(session, user, plan)
