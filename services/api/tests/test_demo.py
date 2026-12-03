import asyncio
import time

import jwt

from app import demo
from tests.conftest import as_user


def visitor(client) -> dict:
    response = client.post("/v1/demo/session")
    assert response.status_code == 200
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def test_visitor_enters_demo_studio_without_account(client):
    headers = visitor(client)
    me = client.get("/v1/me", headers=headers).json()
    assert me["email"] == "visitante@demo.gms"
    studios = client.get("/v1/studios", headers=headers).json()
    assert [(s["slug"], s["role"]) for s in studios] == [("demo", "admin")]


def test_demo_studio_has_games_builds_and_valid_chronicle(client):
    headers = visitor(client)
    studio = client.get("/v1/studios", headers=headers).json()[0]
    games = client.get(f"/v1/studios/{studio['id']}/games", headers=headers).json()
    assert {g["slug"] for g in games} == {"circuito-cronos", "cripta-cronos"}
    builds = client.get(f"/v1/studios/{studio['id']}/games/{games[0]['id']}/builds", headers=headers).json()
    assert len(builds) == 8 and {"uploaded", "failed"} == {b["status"] for b in builds}
    verify = client.get(f"/v1/studios/{studio['id']}/audit/verify", headers=headers).json()
    assert verify["ok"] is True and verify["entries"] > 10


def test_visitor_can_be_the_second_key_of_a_pending_proposal(client):
    headers = visitor(client)
    studio = client.get("/v1/studios", headers=headers).json()[0]
    game = next(
        g
        for g in client.get(f"/v1/studios/{studio['id']}/games", headers=headers).json()
        if g["slug"] == "cripta-cronos"
    )
    base = f"/v1/studios/{studio['id']}/games/{game['id']}"
    config = client.get(f"{base}/environments/prod/config", headers=headers).json()
    pending = config["pending"][0]
    assert pending["changes"] == {"god_mode": {"from": False, "to": True}}
    approved = client.post(f"{base}/config/{pending['id']}/approve", headers=headers)
    assert approved.status_code == 200 and approved.json()["status"] == "active"


def test_lucia_approves_what_the_visitor_proposes(client, monkeypatch):
    headers = visitor(client)
    studio = client.get("/v1/studios", headers=headers).json()[0]
    game = client.get(f"/v1/studios/{studio['id']}/games", headers=headers).json()[0]
    url = f"/v1/studios/{studio['id']}/games/{game['id']}/environments/dev/config"
    params = client.get(url, headers=headers).json()["parameters"]
    critical = next(p["key"] for p in params if p["critical"])
    proposal = client.post(url, json={"changes": {critical: True}, "reason": "Probar la doble llave"}, headers=headers)
    assert proposal.json()["status"] == "pending"
    monkeypatch.setattr(demo, "timedelta", lambda **kw: __import__("datetime").timedelta(seconds=-60))
    assert asyncio.run(demo.approve_visitor_proposals()) >= 1
    assert client.get(url, headers=headers).json()["values"][critical] is True


def test_nightly_reset_rebuilds_a_clean_studio(client):
    asyncio.run(demo.ensure_seeded(force=True))
    headers = visitor(client)
    studio = client.get("/v1/studios", headers=headers).json()[0]
    assert client.get(f"/v1/studios/{studio['id']}/audit/verify", headers=headers).json()["ok"] is True


def test_demo_tokens_cannot_be_forged_and_expire(client):
    forged = jwt.encode(
        {
            "iss": demo.DEMO_ISSUER,
            "aud": "gms-api",
            "sub": demo.VISITOR_SUB,
            "iat": int(time.time()),
            "exp": int(time.time()) + 60,
        },
        "secreto-inventado",
        algorithm="HS256",
    )
    assert client.get("/v1/me", headers={"Authorization": f"Bearer {forged}"}).status_code == 401
    # Un usuario normal no ve el estudio de demo
    assert all(s["slug"] != "demo" for s in client.get("/v1/studios", headers=as_user("ajeno@x.dev")).json())


def test_reset_hour_is_four_in_madrid():
    from datetime import UTC, datetime

    # 2026-12-01 02:00 UTC = 03:00 en Madrid → faltan 60 minutos
    assert demo.seconds_until_reset(datetime(2026, 12, 1, 2, 0, tzinfo=UTC)) == 3600


def test_last_reset_boundary_is_the_most_recent_four_am():
    from datetime import UTC, datetime

    # 02:00 UTC = 03:00 en Madrid → el último restablecimiento fue ayer a las 04:00
    boundary = demo.last_reset_boundary(datetime(2026, 12, 2, 2, 0, tzinfo=UTC))
    assert (boundary.day, boundary.hour) == (1, 4)
    assert demo.last_reset_boundary(datetime(2026, 12, 2, 15, 0, tzinfo=UTC)).day == 2


def test_stale_demo_is_reset_on_startup(client):
    from tests.conftest import OWNER_URL, sql

    sql(OWNER_URL, "UPDATE studios SET created_at = now() - interval '2 days' WHERE slug = 'demo'")
    asyncio.run(demo.ensure_seeded())
    fresh = sql(OWNER_URL, "SELECT created_at > now() - interval '1 minute' AS fresh FROM studios WHERE slug = 'demo'")
    assert fresh[0]["fresh"] is True


def test_demo_bugs_come_with_a_real_replay(client):
    headers = visitor(client)
    studio = client.get("/v1/studios", headers=headers).json()[0]
    games = {g["slug"]: g for g in client.get(f"/v1/studios/{studio['id']}/games", headers=headers).json()}
    base = f"/v1/studios/{studio['id']}/games/{games['circuito-cronos']['id']}/reports"
    reports = client.get(base, headers=headers).json()
    assert [r["number"] for r in reports] == [2, 1] and reports[0]["severity"] == "high"
    replay = client.get(f"{base}/2/replay", headers=headers).json()
    assert replay["game"] == "racing" and replay["finalHash"] == reports[0]["replay_hash"]
    assert any(c[1]["infinite_boost"] for c in replay["configs"])  # el cambio de LiveOps quedó grabado


def test_simulated_players_follow_a_daily_curve():
    from datetime import UTC, datetime

    sim = demo.PlayerSimulator()
    sim.rng.seed(1)
    evening = sim.target(datetime(2026, 12, 3, 19, 0, tzinfo=UTC))  # 20:00 en Madrid
    night = sim.target(datetime(2026, 12, 3, 4, 0, tzinfo=UTC))  # 05:00 en Madrid
    assert evening > 180 and 60 < night < 120


def test_simulated_players_write_the_same_stream_as_real_games(client):
    import os

    import pytest
    import redis as sync_redis

    url = os.environ.get("GMS_TEST_REDIS")
    if not url:
        pytest.skip("sin GMS_TEST_REDIS")
    sim = demo.PlayerSimulator()
    sim.client = __import__("redis.asyncio", fromlist=["from_url"]).from_url(url)
    r = sync_redis.from_url(url, decode_responses=True)
    before = r.xlen("gms:telemetry")
    sent = asyncio.run(sim.tick())
    assert sent > 50 and r.xlen("gms:telemetry") - before == sent
    _, fields = r.xrevrange("gms:telemetry", count=1)[0]
    assert {"s", "g", "e", "sess", "t"} <= fields.keys() and fields["e"] == "prod"


def test_demo_is_rebuilt_when_its_replays_change(client):
    from tests.conftest import OWNER_URL, sql

    asyncio.run(demo.ensure_seeded())
    sql(OWNER_URL, "UPDATE bug_reports SET replay_hash = 'antigua000000000' WHERE number = 1")
    asyncio.run(demo.ensure_seeded())
    hashes = {r["replay_hash"] for r in sql(OWNER_URL, "SELECT replay_hash FROM bug_reports")}
    assert "antigua000000000" not in hashes


def test_demo_dungeon_bug_has_a_voice_note_waiting_for_whisper(client):
    asyncio.run(demo.ensure_seeded())  # una demo sin notas de voz se considera desactualizada
    headers = visitor(client)
    studio = client.get("/v1/studios", headers=headers).json()[0]
    games = {g["slug"]: g for g in client.get(f"/v1/studios/{studio['id']}/games", headers=headers).json()}
    base = f"/v1/studios/{studio['id']}/games/{games['cripta-cronos']['id']}"
    bug = client.get(f"{base}/reports/1", headers=headers).json()
    assert bug["voice_url"] and bug["voice_seconds"] == 7.7
    assert bug["transcript_status"] in ("pending", "done")


def test_demo_has_a_live_rollout_and_a_bad_build_to_try(client):
    asyncio.run(demo.ensure_seeded())
    headers = visitor(client)
    studio = client.get("/v1/studios", headers=headers).json()[0]
    games = {g["slug"]: g for g in client.get(f"/v1/studios/{studio['id']}/games", headers=headers).json()}
    base = f"/v1/studios/{studio['id']}/games/{games['circuito-cronos']['id']}"
    overview = client.get(f"{base}/environments/prod/deploys", headers=headers).json()
    web = next(p for p in overview["platforms"] if p["platform"] == "web")
    assert web["stable"] and web["rollout"]["build"]["label"] == "0.3.2+7" and web["rollout"]["percent"] == 10
    builds = client.get(f"{base}/builds", headers=headers).json()
    assert any(b["version"] == "0.4.0" and b["platform"] == "web" for b in builds)


def test_simulated_players_split_by_version(client):
    import os

    import pytest

    url = os.environ.get("GMS_TEST_REDIS")
    if not url:
        pytest.skip("sin GMS_TEST_REDIS")
    import redis as sync_redis

    asyncio.run(demo.ensure_seeded(force=True))
    sim = demo.PlayerSimulator()
    sim.client = __import__("redis.asyncio", fromlist=["from_url"]).from_url(url)
    asyncio.run(sim.tick())
    r = sync_redis.from_url(url, decode_responses=True)
    versions = {f.get("ver") for _, f in r.xrevrange("gms:telemetry", count=400)}
    assert "0.3.2+7" in versions and len(versions - {None}) >= 2  # estable y canary
