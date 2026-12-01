"""Comprobaciones de salud de las dependencias de la API.

Cada comprobación es una función async independiente: así los tests pueden
sustituirlas sin levantar PostgreSQL, Redis ni el almacenamiento.
"""

import asyncio
import time
from collections.abc import Awaitable, Callable

import asyncpg
import httpx
import redis.asyncio as redis

from app.config import settings

Check = Callable[[], Awaitable[None]]


async def check_postgres() -> None:
    conn = await asyncpg.connect(settings.app_database_url, timeout=settings.check_timeout_s)
    try:
        await conn.fetchval("SELECT 1")
    finally:
        await conn.close()


async def check_redis() -> None:
    client = redis.from_url(settings.redis_url)
    try:
        await client.ping()
    finally:
        await client.aclose()


async def check_storage() -> None:
    """El almacenamiento S3 responde (cualquier respuesta HTTP < 500 cuenta como vivo)."""
    async with httpx.AsyncClient(timeout=settings.check_timeout_s) as client:
        response = await client.get(settings.storage_url)
        if response.status_code >= 500:
            response.raise_for_status()


CHECKS: dict[str, Check] = {
    "postgres": check_postgres,
    "redis": check_redis,
    "storage": check_storage,
}


async def _run(name: str, check: Check) -> tuple[str, dict]:
    start = time.perf_counter()
    try:
        await asyncio.wait_for(check(), timeout=settings.check_timeout_s)
        status = {"ok": True}
    except Exception as exc:  # noqa: BLE001 - queremos informar de cualquier fallo
        status = {"ok": False, "error": type(exc).__name__}
    status["ms"] = round((time.perf_counter() - start) * 1000, 1)
    return name, status


async def run_checks(checks: dict[str, Check] | None = None) -> dict:
    checks = checks if checks is not None else CHECKS
    results = dict(await asyncio.gather(*(_run(n, c) for n, c in checks.items())))
    return {"ok": all(r["ok"] for r in results.values()), "services": results}
