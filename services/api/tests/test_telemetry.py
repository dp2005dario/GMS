import os
from datetime import UTC, datetime

import pytest
import redis

from tests.conftest import as_user

REDIS_URL = os.environ.get("GMS_TEST_REDIS")
LEAD = as_user("lead@telemetria.dev")


def setup(client, name):
    studio = client.post("/v1/studios", json={"name": name}, headers=LEAD).json()
    game = client.post(
        f"/v1/studios/{studio['id']}/games", json={"name": "Carreras", "platforms": ["web"]}, headers=LEAD
    ).json()
    return f"/v1/studios/{studio['id']}/games/{game['id']}/telemetry", game["id"]


def test_telemetry_is_private_to_the_studio(client):
    url, _ = setup(client, "Telemetría Privada")
    stranger = as_user("otro@telemetria.dev")
    client.post("/v1/studios", json={"name": "Otros Telemetría"}, headers=stranger)
    assert client.get(url, headers=stranger).status_code == 404
    assert client.get(f"{url}?env=staging", headers=LEAD).status_code == 422


@pytest.mark.skipif(not REDIS_URL, reason="sin GMS_TEST_REDIS")
def test_reads_minute_aggregates_written_by_ingest(client, monkeypatch):
    from app.routers import telemetry

    monkeypatch.setattr(telemetry.settings, "redis_url", REDIS_URL)
    telemetry.get_redis.cache_clear()
    url, game_id = setup(client, "Telemetría Viva")
    r = redis.from_url(REDIS_URL)
    minute = datetime.now(UTC).strftime("%Y%m%d%H%M")
    r.hset(
        f"gms:tm:{game_id}:prod:{minute}",
        mapping={"events": 12, "type:perf": 4, "type:death": 2, "n:perf": 4, "sum:perf": 220, "fps_lt30": 1},
    )
    r.pfadd(f"gms:tp:{game_id}:prod:{minute}", "ana", "bea", "carla")
    data = client.get(f"{url}?minutes=10", headers=LEAD).json()
    telemetry.get_redis.cache_clear()
    last = data["series"][-1]
    assert len(data["series"]) == 10
    assert last["players"] == 3 and last["events"] == 12 and last["fps"] == 55.0 and last["deaths"] == 2
    assert data["players_now"] == 3 and data["by_type"] == {"perf": 4, "death": 2}
