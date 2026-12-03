import asyncio
import os
from datetime import UTC, datetime, timedelta

import pytest

from app import deploys
from tests.conftest import OWNER_URL, sql
from tests.test_builds import OWNER, register, setup_game, upload

REDIS_URL = os.environ.get("GMS_TEST_REDIS")


# ---------- reglas (sin base de datos) ----------


def test_players_keep_their_bucket_and_split_close_to_the_percentage():
    rid = "0190aaaa-0000-7000-8000-000000000001"
    assert deploys.bucket(rid, "ana") == deploys.bucket(rid, "ana")
    inside = sum(deploys.in_canary(rid, 25, f"jugador-{i}") for i in range(10_000))
    assert 2300 < inside < 2700
    # Un lanzamiento distinto reparte de nuevo (no siempre caen los mismos jugadores)
    other = "0190aaaa-0000-7000-8000-000000000002"
    same = sum(deploys.in_canary(rid, 25, f"j{i}") == deploys.in_canary(other, 25, f"j{i}") for i in range(2000))
    assert same < 1900


def test_evaluate():
    base = deploys.Health("1+1", sessions=200, errors=4, fps=58, fps_samples=1200, fps_var=9)
    assert deploys.evaluate(deploys.Health("2+2", sessions=5), base, {})[0] == "insufficient"
    ok = deploys.Health("2+2", sessions=100, errors=3, fps=57.5, fps_samples=600, fps_var=9)
    assert deploys.evaluate(ok, base, {})[0] == "healthy"
    verdict, reasons = deploys.evaluate(deploys.Health("2+2", sessions=100, errors=30, fps=57), base, {})
    assert verdict == "unhealthy" and "Errores" in reasons[0]
    slow = deploys.Health("2+2", sessions=100, errors=2, fps=41, fps_samples=600, fps_var=40)
    verdict, reasons = deploys.evaluate(slow, base, {})
    assert verdict == "unhealthy" and "FPS" in reasons[0]


def test_bad_luck_with_few_players_is_not_a_rollback():
    """1 error entre 10 jugadores parece mucho (0,1/jugador) pero no es significativo: no se revierte."""
    base = deploys.Health("1+1", sessions=300, errors=3, fps=58, fps_samples=2000, fps_var=30)
    unlucky = deploys.Health("2+2", sessions=10, errors=1, fps=52, fps_samples=60, fps_var=150)
    assert deploys.evaluate(unlucky, base, {})[0] == "healthy"
    # La misma tasa con muchos más jugadores ya sí es una señal clara
    clear = deploys.Health("2+2", sessions=400, errors=40, fps=57, fps_samples=2400, fps_var=30)
    assert deploys.evaluate(clear, base, {})[0] == "unhealthy"


def test_fps_variance_comes_from_the_sum_of_squares():
    values = [58.0, 60.0, 35.0, 59.0]
    n, s, sq = len(values), sum(values), sum(v * v for v in values)
    mean = s / n
    var = (sq / n - mean**2) * n / (n - 1)
    expected = sum((v - mean) ** 2 for v in values) / (n - 1)
    assert abs(var - expected) < 1e-9


# ---------- de extremo a extremo ----------


def ready_build(client, url, version):
    ticket = register(client, url, platform="web", version=version).json()
    upload(ticket)
    assert client.post(f"{url}/{ticket['build']['id']}/complete", headers=OWNER).status_code == 200
    return ticket["build"]["number"]


def setup_deploys(client, name):
    builds_url, studio = setup_game(client, name, platforms=("web",))
    game_base = builds_url.rsplit("/builds", 1)[0]
    deploy_url = f"{game_base}/environments/prod/deploys"
    key = client.post(f"{game_base}/environments/prod/keys", json={"label": "juego"}, headers=OWNER).json()["key"]
    return builds_url, deploy_url, {"X-GMS-Key": key}, studio


def test_first_release_then_gradual_rollout(client):
    builds, url, key, _ = setup_deploys(client, "Despliegues Uno")
    first = ready_build(client, builds, "1.0.0")
    released = client.post(f"{url}/rollouts", json={"build_number": first}, headers=OWNER)
    assert released.status_code == 201 and released.json()["status"] == "completed"
    release = client.get("/v1/runtime/release?platform=web&player=ana", headers=key).json()
    assert release["channel"] == "stable" and release["telemetry_version"] == "1.0.0+1"

    second = ready_build(client, builds, "1.1.0")
    started = client.post(f"{url}/rollouts", json={"build_number": second, "stages": [10, 50, 100]}, headers=OWNER)
    assert started.status_code == 201 and started.json()["percent"] == 10
    assert client.post(f"{url}/rollouts", json={"build_number": second}, headers=OWNER).status_code == 409

    channels = [
        client.get(f"/v1/runtime/release?platform=web&player=p{i}", headers=key).json()["channel"] for i in range(200)
    ]
    assert 8 < channels.count("canary") < 40  # ~10 %

    rid = started.json()["id"]
    overview = client.get(url, headers=OWNER).json()
    web = overview["platforms"][0]
    assert web["stable"]["label"] == "1.0.0+1" and web["rollout"]["build"]["label"] == "1.1.0+2"

    # Promover a mano: 10 → 50 → 100 % y, tras el 100 %, se completa y pasa a ser la estable
    assert client.post(f"{url}/rollouts/{rid}/promote", headers=OWNER).json()["percent"] == 50
    assert client.post(f"{url}/rollouts/{rid}/promote", headers=OWNER).json()["percent"] == 100
    done = client.post(f"{url}/rollouts/{rid}/promote", headers=OWNER).json()
    assert done["status"] == "completed"
    assert client.get("/v1/runtime/release?platform=web&player=ana", headers=key).json()["build_number"] == second


def test_manual_rollback_and_pause(client):
    builds, url, _, studio = setup_deploys(client, "Despliegues Dos")
    client.post(f"{url}/rollouts", json={"build_number": ready_build(client, builds, "1.0.0")}, headers=OWNER)
    rid = client.post(
        f"{url}/rollouts", json={"build_number": ready_build(client, builds, "2.0.0")}, headers=OWNER
    ).json()["id"]
    assert client.post(f"{url}/rollouts/{rid}/pause", headers=OWNER).json()["status"] == "paused"
    assert client.post(f"{url}/rollouts/{rid}/pause", headers=OWNER).status_code == 409
    back = client.post(f"{url}/rollouts/{rid}/rollback", headers=OWNER).json()
    assert back["status"] == "rolled_back" and back["percent"] == 0
    actions = [e["action"] for e in client.get(f"/v1/studios/{studio['id']}/audit", headers=OWNER).json()]
    assert {"deploy.released", "deploy.started", "deploy.paused", "deploy.rolled_back"} <= set(actions)


def test_failed_builds_and_bad_stages_are_rejected(client):
    builds, url, _, _ = setup_deploys(client, "Despliegues Tres")
    ticket = register(client, builds, platform="web").json()
    assert (
        client.post(f"{url}/rollouts", json={"build_number": ticket["build"]["number"]}, headers=OWNER).status_code
        == 409
    )
    n = ready_build(client, builds, "1.0.0")
    assert (
        client.post(f"{url}/rollouts", json={"build_number": n, "stages": [50, 10, 100]}, headers=OWNER).status_code
        == 422
    )
    assert client.post(f"{url}/rollouts", json={"build_number": n, "stages": [5, 50]}, headers=OWNER).status_code == 422


@pytest.mark.skipif(not REDIS_URL, reason="sin GMS_TEST_REDIS")
def test_controller_rolls_back_a_bad_version_and_advances_a_good_one(client, monkeypatch):
    import redis as sync_redis
    import redis.asyncio as aredis

    from app.workers.transcribe import _sessionmaker

    builds, url, _, _ = setup_deploys(client, "Despliegues Auto")
    client.post(f"{url}/rollouts", json={"build_number": ready_build(client, builds, "1.0.0")}, headers=OWNER)
    game_id = url.split("/games/")[1].split("/")[0]
    r = sync_redis.from_url(REDIS_URL)
    minute = datetime.now(UTC).strftime("%Y%m%d%H%M")

    def telemetry(version, sessions, errors, fps):
        r.delete(f"gms:tv:{game_id}:prod:{version}:{minute}", f"gms:tvp:{game_id}:prod:{version}:{minute}")
        r.hset(
            f"gms:tv:{game_id}:prod:{version}:{minute}",
            mapping={
                "events": sessions * 3,
                "type:error": errors,
                "n:perf": sessions,
                "sum:perf": fps * sessions,
                "sq:perf": (fps**2 + 4) * sessions,
            },
        )
        r.pfadd(f"gms:tvp:{game_id}:prod:{version}:{minute}", *[f"{version}-{i}" for i in range(sessions)])

    def tick():
        return asyncio.run(deploys.tick(_sessionmaker(), aredis.from_url(REDIS_URL)))

    # Versión mala: muchos errores → se revierte sola
    bad = client.post(
        f"{url}/rollouts", json={"build_number": ready_build(client, builds, "1.1.0")}, headers=OWNER
    ).json()
    telemetry("1.0.0+1", 300, 3, 59)
    telemetry("1.1.0+2", 60, 25, 58)
    assert tick() == 1
    state = client.get(url, headers=OWNER).json()
    assert state["platforms"][0]["rollout"] is None
    assert state["history"][0]["status"] == "rolled_back" and "Errores" in state["history"][0]["reason"]

    # Versión buena: sana y con la espera cumplida → avanza de etapa
    good = client.post(
        f"{url}/rollouts", json={"build_number": ready_build(client, builds, "1.2.0")}, headers=OWNER
    ).json()
    telemetry("1.2.0+3", 80, 1, 59)
    sql(OWNER_URL, f"UPDATE rollouts SET stage_started_at = now() - interval '10 minutes' WHERE id = '{good['id']}'")
    assert tick() == 1
    live = client.get(url, headers=OWNER).json()["platforms"][0]["rollout"]
    assert live["percent"] == 25 and live["checks"][0]["verdict"] == "healthy"
    assert bad["id"] != good["id"]
    assert datetime.fromisoformat(live["stage_started_at"]) > datetime.now(UTC) - timedelta(minutes=1)


def test_api_starts_with_the_rollout_controller_enabled(monkeypatch):
    """La API debe arrancar con todas sus tareas de fondo activas (como en producción)."""
    from fastapi.testclient import TestClient

    from app.config import settings
    from app.main import app

    monkeypatch.setattr(settings, "rollout_controller", True)
    monkeypatch.setattr(settings, "rollout_check_seconds", 0.05)
    with TestClient(app) as c:
        assert c.get("/health").status_code in (200, 503)
