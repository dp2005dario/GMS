"""Identidad de quien hace la petición.

Fase 1.1: en entorno `dev` se acepta la cabecera `X-Dev-User: email`.
Fase 1.2 la sustituye por tokens de Keycloak (OIDC) sin cambiar nada más de la API.
"""

from datetime import UTC, datetime
from uuid import UUID

from fastapi import Depends, Header, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.db import get_session, set_context
from app.models import Membership, User


async def current_user(
    session: AsyncSession = Depends(get_session),
    x_dev_user: str | None = Header(default=None),
) -> User:
    if settings.env != "dev" or not x_dev_user or "@" not in x_dev_user:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Inicia sesión para continuar")
    email = x_dev_user.strip().lower()
    user = await session.scalar(select(User).where(User.email == email))
    if user is None:
        user = User(email=email, display_name=email.split("@")[0])
        session.add(user)
        await session.flush()
    await set_context(session, user_id=user.id)
    return user


async def studio_member(
    studio_id: UUID,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
) -> Membership:
    await set_context(session, user_id=user.id, studio_id=studio_id)
    membership = await session.scalar(
        select(Membership).where(Membership.studio_id == studio_id, Membership.user_id == user.id)
    )
    expired = membership is not None and membership.expires_at and membership.expires_at <= datetime.now(UTC)
    if membership is None or expired:
        # 404 y no 403: no revelamos que el estudio existe.
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Estudio no encontrado")
    return membership


def require_role(*roles: str):
    async def check(membership: Membership = Depends(studio_member)) -> Membership:
        if membership.role not in roles:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Tu rol no permite esta acción")
        return membership

    return check
