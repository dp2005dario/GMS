"""Telemetría en directo: lee los agregados por minuto que escribe el servicio gms-ingest (Go)."""

from datetime import UTC, datetime, timedelta
from functools import lru_cache
from typing import Literal
from uuid import UUID

import redis.asyncio as redis
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import studio_member
from app.config import settings
from app.db import get_session
from app.models import Game, Membership

router = APIRouter(prefix="/v1/studios/{studio_id}/games/{game_id}/telemetry", tags=["Telemetría"])


@lru_cache
def get_redis() -> redis.Redis:
    return redis.from_url(settings.redis_url, decode_responses=True)


def _minutes(now: datetime, count: int) -> list[datetime]:
    current = now.replace(second=0, microsecond=0)
    return [current - timedelta(minutes=i) for i in range(count - 1, -1, -1)]


def _num(h: dict, key: str) -> float:
    try:
        return float(h.get(key, 0))
    except ValueError:
        return 0.0


@router.get("")
async def telemetry(
    game_id: UUID,
    env: Literal["dev", "qa", "prod"] = "prod",
    minutes: int = Query(default=60, ge=5, le=240),
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
    client: redis.Redis = Depends(get_redis),
) -> dict:
    """Serie por minuto (jugadores únicos, eventos, FPS) y un resumen de la ventana pedida."""
    game = await session.scalar(select(Game).where(Game.id == game_id, Game.studio_id == membership.studio_id))
    if game is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Juego no encontrado")
    stamps = _minutes(datetime.now(UTC), minutes)
    prefix = f"{game.id}:{env}:"
    counters = [f"gms:tm:{prefix}{m:%Y%m%d%H%M}" for m in stamps]
    sessions = [f"gms:tp:{prefix}{m:%Y%m%d%H%M}" for m in stamps]
    try:
        async with client.pipeline(transaction=False) as pipe:
            for c, s in zip(counters, sessions, strict=True):
                pipe.hgetall(c)
                pipe.pfcount(s)
            pipe.pfcount(*sessions)  # jugadores únicos en toda la ventana (unión de HyperLogLogs)
            pipe.pfcount(*sessions[-2:])  # «ahora»: este minuto y el anterior
            results = await pipe.execute()
    except redis.RedisError:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "La telemetría no está disponible") from None

    series, by_type = [], {}
    for i, stamp in enumerate(stamps):
        h, players = results[2 * i], results[2 * i + 1]
        perf_n = _num(h, "n:perf")
        for field, value in h.items():
            if field.startswith("type:"):
                by_type[field[5:]] = by_type.get(field[5:], 0) + int(value)
        series.append(
            {
                "minute": stamp.isoformat(),
                "players": players,
                "events": int(_num(h, "events")),
                "fps": round(_num(h, "sum:perf") / perf_n, 1) if perf_n else None,
                "low_fps": int(_num(h, "fps_lt30")),
                "deaths": int(_num(h, "type:death")),
                "errors": int(_num(h, "type:error")),
            }
        )
    fps_points = [p["fps"] for p in series if p["fps"] is not None]
    return {
        "env": env,
        "minutes": minutes,
        "players_now": results[-1],
        "players_window": results[-2],
        "events_window": sum(p["events"] for p in series),
        "fps_avg": round(sum(fps_points) / len(fps_points), 1) if fps_points else None,
        "by_type": dict(sorted(by_type.items(), key=lambda kv: -kv[1])),
        "series": series,
    }
