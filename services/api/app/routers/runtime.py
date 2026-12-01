"""API que usan los juegos (con su clave de entorno, no con una cuenta de persona)."""

from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app import liveops
from app.db import get_session, set_context
from app.models import ApiKey, ConfigParameter, ConfigVersion, Environment, Game
from app.routers.liveops import hash_key
from app.schemas import RuntimeConfig

router = APIRouter(prefix="/v1/runtime", tags=["Runtime (juegos)"])


async def game_key(
    x_gms_key: str | None = Header(default=None, description="Clave del entorno: gms_<entorno>_…"),
    session: AsyncSession = Depends(get_session),
) -> ApiKey:
    invalid = HTTPException(status.HTTP_401_UNAUTHORIZED, "Clave de juego no válida o revocada")
    if not x_gms_key:
        raise invalid
    parts = x_gms_key.split("_", 3)
    if len(parts) != 4 or parts[0] != "gms":
        raise invalid
    try:
        studio_id = UUID(hex=parts[2])
    except ValueError:
        raise invalid from None
    await set_context(session, studio_id=studio_id)
    api_key = await session.scalar(select(ApiKey).where(ApiKey.key_hash == hash_key(x_gms_key)))
    if api_key is None or api_key.revoked_at is not None:
        raise invalid
    now = datetime.now(UTC)
    if api_key.last_used_at is None or now - api_key.last_used_at > timedelta(minutes=1):
        api_key.last_used_at = now  # sin escribir en cada petición: como mucho una vez por minuto
    return api_key


@router.get("/config", response_model=RuntimeConfig)
async def runtime_config(
    request: Request,
    response: Response,
    api_key: ApiKey = Depends(game_key),
    session: AsyncSession = Depends(get_session),
):
    """Configuración en vivo del entorno. Con `If-None-Match` devuelve 304 si no ha cambiado,
    así el juego puede preguntar cada pocos segundos sin gastar casi nada."""
    environment = await session.get(Environment, api_key.environment_id)
    game = await session.get(Game, api_key.game_id)
    parameters = list(
        await session.scalars(
            select(ConfigParameter).where(ConfigParameter.game_id == game.id).order_by(ConfigParameter.position)
        )
    )
    active = await session.scalar(
        select(ConfigVersion).where(ConfigVersion.environment_id == environment.id, ConfigVersion.status == "active")
    )
    version = active.number if active else 0
    etag = f'"{environment.id.hex[:8]}-{version}-{len(parameters)}"'
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers={"ETag": etag})
    response.headers["ETag"] = etag
    response.headers["Cache-Control"] = "no-cache"
    return {
        "game": game.slug,
        "environment": environment.name,
        "version": version,
        "values": liveops.effective_values(parameters, active.values if active else None),
    }
