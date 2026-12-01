from collections.abc import AsyncIterator
from functools import lru_cache
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine

from app.config import settings


def sa_url(url: str) -> str:
    return url.replace("postgresql://", "postgresql+asyncpg://", 1)


@lru_cache
def get_engine() -> AsyncEngine:
    return create_async_engine(sa_url(settings.app_database_url), pool_pre_ping=True)


@lru_cache
def get_sessionmaker() -> async_sessionmaker[AsyncSession]:
    return async_sessionmaker(get_engine(), expire_on_commit=False)


async def get_session() -> AsyncIterator[AsyncSession]:
    """Una transacción por petición: o se guarda todo, o nada."""
    async with get_sessionmaker()() as session, session.begin():
        yield session


async def set_context(
    session: AsyncSession, *, user_id: UUID | None = None, studio_id: UUID | None = None
) -> None:
    """Indica a PostgreSQL quién pide y para qué estudio. Las políticas RLS filtran con estos valores.

    `set_config(..., true)` solo dura hasta el final de la transacción, así que nunca se filtra
    a otra petición que reutilice la misma conexión.
    """
    await session.execute(
        text("SELECT set_config('app.user_id', :u, true), set_config('app.studio_id', :s, true)"),
        {"u": str(user_id) if user_id else "", "s": str(studio_id) if studio_id else ""},
    )
