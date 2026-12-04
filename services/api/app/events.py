"""Eventos internos: outbox en PostgreSQL → Redis Streams.

Por qué outbox: si la API guardara en la base y luego publicara en Redis por separado, un fallo
entre ambos pasos perdería eventos o publicaría cosas que nunca se guardaron. Aquí el evento se
escribe en la misma transacción que el cambio, y un publicador lo envía después a Redis.
Los consumidores (web en tiempo real, workers de canary, IA…) leen del stream `gms:events`.

Trazas: el evento guarda la traza de la petición que lo creó (`traceparent`). El publicador abre su
tramo como hijo de ella y la reenvía en el mensaje de Redis, así en Jaeger se ve la petición, la
escritura en la outbox y la publicación en una sola traza aunque ocurran en momentos distintos.
"""

import asyncio
import json
import logging
from collections.abc import AsyncIterator
from typing import Protocol
from uuid import UUID

import asyncpg
import redis.asyncio as redis
from opentelemetry.trace import SpanKind
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app import tracing
from app.config import settings

STREAM = "gms:events"
STREAM_MAXLEN = 100_000  # Redis recorta lo más antiguo; el histórico completo vive en la crónica.
# La web espera eventos con XREAD bloqueante. El timeout de lectura del socket debe ser mayor que la
# espera: redis-py 8 trae 5 s por defecto y cortaba cada XREAD de 15 s con un TimeoutError.
STREAM_BLOCK_MS = 15_000
STREAM_SOCKET_TIMEOUT_S = STREAM_BLOCK_MS / 1000 + 10
log = logging.getLogger("gms.events")


async def emit(
    session: AsyncSession,
    *,
    studio_id: UUID,
    event_type: str,
    resource_type: str,
    resource_id: UUID | None,
    payload: dict,
) -> None:
    await session.execute(
        text(
            "INSERT INTO outbox (studio_id, event_type, resource_type, resource_id, payload, traceparent) "
            "VALUES (:s, :t, :rt, :rid, CAST(:p AS jsonb), :tp)"
        ),
        {
            "s": studio_id,
            "t": event_type,
            "rt": resource_type,
            "rid": resource_id,
            "p": json.dumps(payload, ensure_ascii=False),
            "tp": tracing.current_traceparent(),
        },
    )


class Sink(Protocol):
    async def publish(self, fields: dict[str, str]) -> None: ...


class RedisSink:
    def __init__(self, client: redis.Redis) -> None:
        self.client = client

    async def publish(self, fields: dict[str, str]) -> None:
        await self.client.xadd(STREAM, fields, maxlen=STREAM_MAXLEN, approximate=True)


async def publish_pending(conn: asyncpg.Connection, sink: Sink, batch: int = 200) -> int:
    """Publica eventos pendientes en orden. Devuelve cuántos ha enviado.

    `FOR UPDATE SKIP LOCKED` permite varios publicadores a la vez sin enviar dos veces el mismo.
    """
    async with conn.transaction():
        rows = await conn.fetch(
            "SELECT id, studio_id, event_type, resource_type, resource_id, payload, created_at, traceparent "
            "FROM outbox WHERE published_at IS NULL ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED",
            batch,
        )
        for row in rows:
            fields = {
                "id": str(row["id"]),
                "studio_id": str(row["studio_id"]),
                "type": row["event_type"],
                "resource_type": row["resource_type"],
                "resource_id": str(row["resource_id"]) if row["resource_id"] else "",
                "payload": row["payload"] if isinstance(row["payload"], str) else json.dumps(row["payload"]),
                "created_at": row["created_at"].isoformat(),
            }
            with tracing.tracer.start_as_current_span(
                f"{STREAM} publish",
                context=tracing.context_from(row["traceparent"]),
                kind=SpanKind.PRODUCER,
                attributes={
                    "messaging.system": "redis",
                    "messaging.destination.name": STREAM,
                    "messaging.message.id": fields["id"],
                    "gms.event.type": fields["type"],
                    "gms.studio_id": fields["studio_id"],
                },
            ):
                if traceparent := tracing.current_traceparent():
                    fields["traceparent"] = traceparent
                await sink.publish(fields)
        if rows:
            await conn.execute(
                "UPDATE outbox SET published_at = now() WHERE id = ANY($1::bigint[])", [r["id"] for r in rows]
            )
    return len(rows)


async def run_publisher(stop: asyncio.Event, interval_s: float = 0.5) -> None:
    """Bucle del publicador. Se recupera solo si PostgreSQL o Redis se caen."""
    client = redis.from_url(settings.redis_url)
    sink = RedisSink(client)
    conn: asyncpg.Connection | None = None
    try:
        while not stop.is_set():
            try:
                if conn is None or conn.is_closed():
                    # Conexión de sistema: el publicador lee eventos de todos los estudios.
                    conn = await asyncpg.connect(settings.database_url)
                sent = await publish_pending(conn, sink)
                if sent:
                    continue  # quedan más: sigue sin esperar
            except Exception:  # noqa: BLE001
                log.warning("Publicador de eventos: reintento en 5 s", exc_info=True)
                conn = None
                await _sleep(stop, 5)
                continue
            await _sleep(stop, interval_s)
    finally:
        if conn is not None and not conn.is_closed():
            await conn.close()
        await client.aclose()


async def _sleep(stop: asyncio.Event, seconds: float) -> None:
    try:
        await asyncio.wait_for(stop.wait(), timeout=seconds)
    except TimeoutError:
        pass


async def stream_for_studio(studio_id: UUID, last_id: str = "$") -> AsyncIterator[dict]:
    """Eventos de un estudio en tiempo real (para la web). Bloquea hasta STREAM_BLOCK_MS por lectura."""
    client = redis.from_url(settings.redis_url, decode_responses=True, socket_timeout=STREAM_SOCKET_TIMEOUT_S)
    try:
        while True:
            result = await client.xread({STREAM: last_id}, block=STREAM_BLOCK_MS, count=100)
            if not result:
                yield {"type": "ping"}
                continue
            for _, messages in result:
                for message_id, fields in messages:
                    last_id = message_id
                    if fields.get("studio_id") == str(studio_id):
                        yield {
                            "type": fields["type"],
                            "resource_type": fields["resource_type"],
                            "resource_id": fields["resource_id"] or None,
                            "payload": json.loads(fields["payload"]),
                            "created_at": fields["created_at"],
                        }
    finally:
        await client.aclose()
