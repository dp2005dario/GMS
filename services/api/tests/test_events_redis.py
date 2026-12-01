"""Integración real con Redis: el publicador lleva los eventos de la outbox al stream
y el stream de la web solo entrega los del estudio correcto. Se salta si no hay Redis."""

import asyncio
import os
from uuid import UUID

import pytest
import redis

from app import events
from tests.conftest import as_user

REDIS_URL = os.environ.get("REDIS_URL", "redis://localhost:6379/0")
ANA = as_user("redis@cronos.dev")
BRUNO = as_user("redis-otro@cronos.dev")


def redis_available() -> bool:
    try:
        return redis.from_url(REDIS_URL, socket_connect_timeout=0.5).ping()
    except redis.RedisError:
        return False


pytestmark = pytest.mark.skipif(not redis_available(), reason="Redis no disponible")


def test_publisher_and_studio_stream_end_to_end(client, monkeypatch):
    monkeypatch.setattr(events.settings, "redis_url", REDIS_URL)
    mine = client.post("/v1/studios", json={"name": "Tiempo Real"}, headers=ANA).json()
    theirs = client.post("/v1/studios", json={"name": "Ajeno Real"}, headers=BRUNO).json()

    async def scenario():
        received = []

        async def listen():
            async for event in events.stream_for_studio(UUID(mine["id"]), last_id="0"):
                if event["type"] != "ping" and event["payload"].get("seq") is not None:
                    received.append(event)
                if any(e["type"] == "game.created" for e in received):
                    return

        stop = asyncio.Event()
        publisher = asyncio.create_task(events.run_publisher(stop, interval_s=0.05))
        await asyncio.to_thread(
            client.post,
            f"/v1/studios/{mine['id']}/games",
            json={"name": "Juego en Vivo", "platforms": ["web"]},
            headers=ANA,
        )
        await asyncio.wait_for(listen(), timeout=10)
        stop.set()
        await publisher
        return received

    received = asyncio.run(scenario())
    types = [e["type"] for e in received]
    assert "game.created" in types and "studio.created" in types
    assert all(e["payload"].get("name") != "Ajeno Real" for e in received)  # nada de otro estudio
    assert theirs["id"] != mine["id"]
