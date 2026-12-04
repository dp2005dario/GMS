"""Identidad de quien hace la petición.

Los usuarios inician sesión en Keycloak (registro abierto) y llaman a la API con un token JWT.
La API verifica la firma con las claves públicas de Keycloak, el emisor, la audiencia y la
caducidad; después crea o actualiza su usuario local, enlazado por el `sub` del token.
"""

from datetime import UTC, datetime
from functools import lru_cache
from uuid import UUID

import anyio
import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import OAuth2AuthorizationCodeBearer
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app import avatars, storage
from app.config import settings
from app.db import get_session, set_context
from app.ids import uuid7
from app.models import Membership, User

oauth2 = OAuth2AuthorizationCodeBearer(
    authorizationUrl=f"{settings.oidc_issuer}/protocol/openid-connect/auth",
    tokenUrl=f"{settings.oidc_issuer}/protocol/openid-connect/token",
    scopes={"openid": "Identidad", "email": "Email", "profile": "Nombre"},
    auto_error=False,
)


def unauthorized(detail: str) -> HTTPException:
    return HTTPException(status.HTTP_401_UNAUTHORIZED, detail, headers={"WWW-Authenticate": "Bearer"})


@lru_cache
def _jwks_client() -> jwt.PyJWKClient:
    return jwt.PyJWKClient(settings.oidc_jwks_url, cache_keys=True, lifespan=3600)


def signing_key_for(token: str):
    """Clave pública de Keycloak que firmó este token (se cachea una hora)."""
    return _jwks_client().get_signing_key_from_jwt(token).key


async def decode_token(token: str) -> dict:
    from app import demo

    # Los visitantes de la demo traen un token firmado por la propia API; el resto, por Keycloak.
    unverified_issuer = jwt.decode(token, options={"verify_signature": False}).get("iss")
    if settings.demo_enabled and unverified_issuer == demo.DEMO_ISSUER:
        key, issuer = demo.demo_public_key(), demo.DEMO_ISSUER
    else:
        key, issuer = await anyio.to_thread.run_sync(signing_key_for, token), settings.oidc_issuer
    return jwt.decode(
        token,
        key,
        algorithms=["RS256"],
        audience=settings.oidc_audience,
        issuer=issuer,
        leeway=30,
        options={"require": ["exp", "iat", "iss", "aud", "sub"]},
    )


async def current_user(
    token: str | None = Depends(oauth2),
    session: AsyncSession = Depends(get_session),
) -> User:
    if not token:
        raise unauthorized("Inicia sesión para continuar")
    try:
        claims = await decode_token(token)
    except (jwt.PyJWTError, jwt.PyJWKClientError):
        raise unauthorized("Sesión no válida o caducada") from None

    subject = claims["sub"]
    email = (claims.get("email") or f"{subject}@usuarios.gms").lower()
    name = (claims.get("name") or claims.get("preferred_username") or email.split("@")[0])[:80]

    user = await session.scalar(select(User).where(User.external_id == subject))
    if user is None:
        # Primer inicio de sesión: enlaza con una cuenta previa del mismo email o crea una nueva.
        user = await session.scalar(select(User).where(User.email == email, User.external_id.is_(None)))
        if user is not None:
            user.external_id = subject
        else:
            # La web pide /v1/me y /v1/studios a la vez: las dos llegan aquí con la cuenta aún sin crear. Con
            # ON CONFLICT la segunda espera a la primera y luego lee su fila, en vez de chocar con el email (500).
            await session.execute(
                pg_insert(User)
                .values(id=uuid7(), email=email, display_name=name, external_id=subject)
                .on_conflict_do_nothing()
            )
            user = await session.scalar(select(User).where(User.external_id == subject))
            if user is None:
                raise HTTPException(status.HTTP_409_CONFLICT, "Ese email ya está enlazado a otra cuenta de GMS")
    user.email, user.display_name = email, name
    # Foto del proveedor (Google, GitHub…): se copia una vez, la primera vez que llega o si cambia
    await avatars.import_picture(storage.get_storage(), user, claims.get("picture"))
    await session.flush()
    await set_context(session, user_id=user.id)
    return user


def active(membership: Membership | None, now: datetime | None = None) -> bool:
    """¿Sigue en vigor? Un pase caducado es como no ser miembro (RLS piensa lo mismo)."""
    if membership is None:
        return False
    return membership.expires_at is None or membership.expires_at > (now or datetime.now(UTC))


async def studio_member(
    studio_id: UUID,
    request: Request,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
) -> Membership:
    await set_context(session, user_id=user.id, studio_id=studio_id)
    membership = await session.scalar(
        select(Membership).where(Membership.studio_id == studio_id, Membership.user_id == user.id)
    )
    if not active(membership):
        # 404 y no 403: no revelamos que el estudio existe.
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Estudio no encontrado")
    # Un pase limitado a algunos juegos no ve los demás (RLS también los oculta: esto da un 404 claro)
    game = request.path_params.get("game_id")
    if membership.game_ids is not None and game is not None and str(game) not in {str(g) for g in membership.game_ids}:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Juego no encontrado")
    return membership


def require(permission: str):
    """Dependencia: el miembro debe tener este permiso (ver app/permissions.py)."""
    from app.permissions import allowed

    async def check(membership: Membership = Depends(studio_member)) -> Membership:
        if not allowed(permission, membership.role, limited=membership.game_ids is not None):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Tu rol no permite esta acción")
        return membership

    return check


def require_role(*roles: str):
    async def check(membership: Membership = Depends(studio_member)) -> Membership:
        if membership.role not in roles:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Tu rol no permite esta acción")
        return membership

    return check


async def member_from_token(token: str | None, studio_id: UUID) -> Membership | None:
    """Comprobación de pertenencia con su propia sesión corta (para streams de larga duración)."""
    from app.db import get_sessionmaker

    if not token:
        raise unauthorized("Inicia sesión para continuar")
    try:
        claims = await decode_token(token)
    except (jwt.PyJWTError, jwt.PyJWKClientError):
        raise unauthorized("Sesión no válida o caducada") from None
    async with get_sessionmaker()() as session, session.begin():
        user = await session.scalar(select(User).where(User.external_id == claims["sub"]))
        if user is None:
            return None
        await set_context(session, user_id=user.id, studio_id=studio_id)
        membership = await session.scalar(
            select(Membership).where(Membership.studio_id == studio_id, Membership.user_id == user.id)
        )
        return membership if active(membership) else None
