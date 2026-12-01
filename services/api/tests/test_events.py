import asyncio
import json

import asyncpg

from app.events import publish_pending
from tests.conftest import APP_URL, OWNER_URL, as_user, sql

ANA = as_user("eventos@cronos.dev")


class MemorySink:
    def __init__(self) -> None:
        self.published: list[dict] = []

    async def publish(self, fields: dict[str, str]) -> None:
        self.published.append(fields)


def publish_all() -> list[dict]:
    async def run():
        sink = MemorySink()
        conn = await asyncpg.connect(OWNER_URL)
        try:
            while await publish_pending(conn, sink):
                pass
        finally:
            await conn.close()
        return sink.published

    return asyncio.run(run())


def test_every_audited_action_emits_an_event_in_the_same_transaction(client):
    publish_all()  # vacía lo que hayan dejado otros tests
    studio = client.post("/v1/studios", json={"name": "Eventos SA"}, headers=ANA).json()
    client.post(f"/v1/studios/{studio['id']}/games", json={"name": "Eco", "platforms": ["web"]}, headers=ANA)

    published = [e for e in publish_all() if e["studio_id"] == studio["id"]]
    assert [e["type"] for e in published] == ["studio.created", "game.created"]
    assert json.loads(published[1]["payload"])["platforms"] == ["web"]
    assert publish_all() == []  # nada se publica dos veces


def test_failed_request_emits_nothing(client):
    publish_all()
    client.post("/v1/studios", json={"name": "Eventos SA"}, headers=ANA)  # 409: ya existe
    assert publish_all() == []


def test_app_role_cannot_read_other_studios_events(client):
    import pytest

    with pytest.raises(asyncpg.InsufficientPrivilegeError):
        sql(APP_URL, "SELECT * FROM outbox")


def test_archived_games_are_hidden_but_kept(client):
    studio = client.post("/v1/studios", json={"name": "Archivo Games"}, headers=ANA).json()
    base = f"/v1/studios/{studio['id']}/games"
    game = client.post(base, json={"name": "Prueba", "platforms": ["steam"]}, headers=ANA).json()

    archived = client.patch(f"{base}/{game['id']}", json={"archived": True}, headers=ANA)
    assert archived.status_code == 200 and archived.json()["archived_at"]
    assert client.get(base, headers=ANA).json() == []
    assert len(client.get(f"{base}?include_archived=true", headers=ANA).json()) == 1
    build = {"platform": "steam", "size_bytes": 1, "sha256": "a" * 64}
    assert client.post(f"{base}/{game['id']}/builds", json=build, headers=ANA).status_code == 409

    client.patch(f"{base}/{game['id']}", json={"archived": False}, headers=ANA)
    assert len(client.get(base, headers=ANA).json()) == 1
    actions = [e["action"] for e in client.get(f"/v1/studios/{studio['id']}/audit", headers=ANA).json()]
    assert actions[:2] == ["game.restored", "game.archived"]


def test_studio_slug_can_change_once_free(client):
    studio = client.post(
        "/v1/studios", json={"name": "Slug Raro", "slug": "i440avr-kqcg"}, headers=ANA
    ).json()
    response = client.patch(f"/v1/studios/{studio['id']}", json={"slug": "estudio-limpio"}, headers=ANA)
    assert response.json()["slug"] == "estudio-limpio"
    other = client.post("/v1/studios", json={"name": "Otro"}, headers=ANA).json()
    conflict = client.patch(f"/v1/studios/{other['id']}", json={"slug": "estudio-limpio"}, headers=ANA)
    assert conflict.status_code == 409
