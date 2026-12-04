"""Supervisión del estudio (pantalla 9 · B, bloque 6.5): simulacro de cuenta comprometida, recibos de aprobación,
desviaciones de los accesos acordados y limpieza del almacenamiento."""

import asyncio
import uuid
from datetime import UTC, datetime

import pytest

from app import oversight
from tests.conftest import FAKE_STORAGE, OWNER_URL, sql
from tests.test_builds import OWNER, register, setup_game, upload
from tests.test_team import join, user, user_id

# ---------- Simulacro (sin base de datos) ----------


def zones(result):
    return {z["key"]: z for z in result["zones"]}


def test_a_compromised_developer_reaches_their_floors_but_not_production_with_two_keys():
    result = oversight.drill("developer", limited=False, games=None, approvals={"deploys.production": 2})
    by = zones(result)
    assert by["programacion"]["state"] == "reachable"
    assert "Lanzar despliegues en dev y qa" in by["programacion"]["can"]
    assert by["liveops"]["state"] == "reachable" and any("doble llave" in g for g in by["liveops"]["guarded"])
    assert by["produccion"]["state"] == "read"
    prod = result["production"]
    assert prod["alone"] == [] and prod["double_key"]
    assert "Publicar builds en producción" in prod["guarded"]
    assert not result["escalation"]


def test_with_one_key_the_same_account_publishes_to_production():
    prod = oversight.drill("developer", limited=False, games=None, approvals={"deploys.production": 1})["production"]
    assert prod["alone"] == ["Publicar builds en producción"] and not prod["double_key"]


def test_an_admin_could_invite_an_accomplice_and_skip_the_double_key():
    result = oversight.drill("admin", limited=False, games=None, approvals={"deploys.production": 2})
    assert result["escalation"]
    assert any("Invitar a otra cuenta" in a for a in result["production"]["alone"])
    assert zones(result)["produccion"]["state"] == "reachable"


def test_approving_alone_changes_nothing():
    """Quien solo puede dar la segunda llave no cambia nada sin que otra persona lo pida."""
    by = zones(oversight.drill("admin", limited=False, games=None, approvals={}))
    assert any("segunda llave" in g for g in by["produccion"]["guarded"])


def test_a_pass_only_reaches_its_games_and_viewers_reach_nothing():
    artist = oversight.drill("artist", limited=True, games=["Cripta Cronos"], approvals={})
    assert zones(artist)["arte"]["scope"] == "solo en Cripta Cronos"
    assert artist["reachable"] == 1
    viewer = oversight.drill("viewer", limited=False, games=None, approvals={})
    assert viewer["reachable"] == 0 and {z["state"] for z in viewer["zones"]} == {"read"}


# ---------- Desviaciones (sin base de datos) ----------


def snap(members, rules=None):
    return oversight.snapshot(members, rules or {})


def member(uid, role, *, games=None, until=None):
    return {"user_id": uid, "name": uid.title(), "role": role, "game_ids": games, "expires_at": until}


def test_drift_lists_what_was_not_agreed_widest_first():
    agreed = snap(
        [
            member("ana", "viewer"),
            member("sara", "artist", games=["g1"], until=datetime(2026, 12, 17, tzinfo=UTC)),
            member("rafa", "artist"),
        ],
        {"deploys.production": 2},
    )
    current = snap(
        [
            member("ana", "developer"),
            member("sara", "artist", games=["g1"], until=datetime(2026, 12, 31, tzinfo=UTC)),
            member("iris", "qa"),
        ],
        {"deploys.production": 1},
    )
    items = oversight.drift(agreed, current)
    texts = [i["text"] for i in items]
    assert "Pase de Sara: 17 dic → 31 dic" in texts
    assert "Ana: de lectura a desarrollo" in texts
    assert "Iris entró como qa" in texts
    assert "Publicar en producción: de 2 a 1 llave" in texts
    assert "Rafa ya no está en el estudio" in texts
    assert all(i["wider"] for i in items[:4]) and not items[-1]["wider"]
    assert oversight.drift(current, current) == []


# ---------- Limpieza (sin base de datos) ----------


def test_cleanup_keeps_the_newest_and_never_what_is_published():
    g = uuid.uuid4()
    builds = [oversight.StoredBuild(uuid.uuid4(), g, "steam", n, 100 * n, "uploaded") for n in range(1, 8)]
    builds.append(oversight.StoredBuild(uuid.uuid4(), g, "web", 1, 50, "uploaded"))
    builds.append(oversight.StoredBuild(uuid.uuid4(), g, "steam", 8, 999, "failed"))
    published = builds[0].id  # la 1 sigue publicada en algún entorno
    plan = oversight.cleanup_plan(builds, 3, {published})
    assert [b.number for b in plan] == [2, 3, 4]
    assert sum(b.size_bytes for b in plan) == 900


# ---------- Con la API ----------


def test_drill_endpoint_changes_nothing(client):
    _, studio = setup_game(client, "Simulacro")
    dev = user("simulacro-dev")
    join(client, dev, studio["id"], OWNER, role="developer")
    before = client.get(f"/v1/studios/{studio['id']}/audit", headers=OWNER).json()
    result = client.get(f"/v1/studios/{studio['id']}/drill/{user_id('simulacro-dev')}", headers=dev).json()
    assert result["person"]["name"] == "Simulacro-Dev" and result["role"] == "developer"
    # Con la regla por defecto (una llave) el desarrollador publicaría en prod él solo: el simulacro lo dice
    assert result["production"]["alone"] == ["Publicar builds en producción"]
    assert client.get(f"/v1/studios/{studio['id']}/audit", headers=OWNER).json() == before
    assert client.get(f"/v1/studios/{studio['id']}/drill/{uuid.uuid4()}", headers=dev).status_code == 404


def test_receipts_bind_approvals_to_the_exact_version(client):
    url, studio = setup_game(client, "Recibos", platforms=("web",))
    game_base = url.rsplit("/builds", 1)[0]
    second = user("recibos-llave")
    join(client, second, studio["id"], OWNER, role="admin")
    client.put(f"/v1/studios/{studio['id']}/guard/deploys.production", json={"approvals": 2}, headers=OWNER)
    ticket = register(client, url, platform="web", version="1.0.0").json()
    upload(ticket)
    client.post(f"{url}/{ticket['build']['id']}/complete", headers=OWNER)
    deploys = f"{game_base}/environments/prod/deploys"
    asked = client.post(f"{deploys}/rollouts", json={"build_number": 1}, headers=OWNER).json()
    client.post(f"{deploys}/rollouts/{asked['id']}/approval", json={"approve": True}, headers=second)

    receipts = client.get(f"/v1/studios/{studio['id']}/receipts", headers=OWNER).json()
    deploy = next(r for r in receipts if r["kind"] == "deploy")
    assert deploy["state"] == "valid" and deploy["fingerprint"].startswith("sha256 ")
    assert deploy["approved_by"]["name"] == "Recibos-Llave"

    # Si alguien cambiara la build aprobada por debajo, el recibo deja de cuadrar
    sql(OWNER_URL, "UPDATE builds SET sha256 = $1 WHERE id = $2", "0" * 64, uuid.UUID(ticket["build"]["id"]))
    deploy = next(r for r in client.get(f"/v1/studios/{studio['id']}/receipts", headers=OWNER).json())
    assert deploy["state"] == "mismatch"


def test_drift_against_the_agreed_access(client):
    tag = "deriva"
    owner = user(f"prop-{tag}")
    studio = client.post("/v1/studios", json={"name": "Desviaciones"}, headers=owner).json()
    url = f"/v1/studios/{studio['id']}"
    assert client.get(f"{url}/access-drift", headers=owner).json()["agreed_at"] is None
    artist = user(f"arte-{tag}")
    join(client, artist, studio["id"], owner, role="artist")
    assert client.post(f"{url}/access-agreement", headers=artist).status_code == 403
    assert client.post(f"{url}/access-agreement", headers=owner).status_code == 200
    assert client.get(f"{url}/access-drift", headers=owner).json()["items"] == []

    client.patch(f"{url}/members/{user_id(f'arte-{tag}')}", json={"role": "developer"}, headers=owner)
    drift = client.get(f"{url}/access-drift", headers=owner).json()
    assert drift["wider"] == 1 and drift["items"][0]["text"] == "Arte-Deriva: de arte a desarrollo"
    assert drift["agreed_by"]["name"] == "Prop-Deriva"
    # Aceptarlo: queda en la crónica qué se aceptó
    client.post(f"{url}/access-agreement", headers=owner)
    assert client.get(f"{url}/access-drift", headers=owner).json()["items"] == []
    entry = client.get(f"{url}/audit", headers=owner).json()[0]
    assert entry["action"] == "access.agreed" and entry["data"]["accepted"] == ["Arte-Deriva: de arte a desarrollo"]


def test_retention_simulates_then_frees_only_old_unpublished_builds(client):
    url, studio = setup_game(client, "Conservación", platforms=("web",))
    game_base = url.rsplit("/builds", 1)[0]
    keys = []
    for n in range(1, 5):
        ticket = register(client, url, platform="web", version=f"1.{n}.0").json()
        upload(ticket)
        client.post(f"{url}/{ticket['build']['id']}/complete", headers=OWNER)
        keys.append(ticket["upload_url"].split("/gms/", 1)[1].split("?", 1)[0])
    # La 1 se publica en dev: protegida aunque sea la más antigua
    client.post(f"{game_base}/environments/dev/deploys/rollouts", json={"build_number": 1}, headers=OWNER)

    base = f"/v1/studios/{studio['id']}"
    sim = client.get(f"{base}/retention?keep=2", headers=OWNER).json()
    assert sim["count"] == 1 and sim["builds"][0]["number"] == 2 and sim["keep_builds"] is None
    assert all(k in FAKE_STORAGE.objects for k in keys)  # simular no borra nada

    freed = client.post(f"{base}/storage/cleanup", json={"keep_builds": 2}, headers=OWNER).json()
    assert freed["count"] == 1 and keys[1] not in FAKE_STORAGE.objects and keys[0] in FAKE_STORAGE.objects
    builds = {b["number"]: b for b in client.get(url, headers=OWNER).json()}
    assert builds[2]["status"] == "purged" and builds[2]["purged_at"] and builds[1]["status"] == "uploaded"
    assert client.get(f"{base}/audit", headers=OWNER).json()[0]["action"] == "storage.cleaned"
    # Una build liberada ya no se puede desplegar
    again = client.post(f"{game_base}/environments/qa/deploys/rollouts", json={"build_number": 2}, headers=OWNER)
    assert again.status_code in (400, 409, 422)

    # La regla se guarda y la aplica la tarea de fondo
    assert client.put(f"{base}/retention", json={"keep_builds": 1}, headers=OWNER).json() == {"keep_builds": 1}
    from app.demo import _system_sessionmaker
    from app.routers.oversight import apply_retention

    async def run():
        async with _system_sessionmaker()() as session, session.begin():
            return await apply_retention(session)

    assert asyncio.run(run()) >= 1
    assert keys[2] not in FAKE_STORAGE.objects and keys[3] in FAKE_STORAGE.objects


@pytest.mark.parametrize("path", ["retention", "receipts", "access-drift"])
def test_oversight_needs_studio_access(client, path):
    _, studio = setup_game(client, f"Ajeno {path}")
    outsider = user(f"ajeno-{path}")
    client.get("/v1/me", headers=outsider)
    assert client.get(f"/v1/studios/{studio['id']}/{path}", headers=outsider).status_code in (403, 404)


def test_the_demo_shows_the_drill_and_the_drift(client):
    from app import demo
    from tests.test_demo_assets import visitor

    asyncio.run(demo.ensure_seeded(force=True))
    headers, studio_id = visitor(client)
    members = {m["name"]: m for m in client.get(f"/v1/studios/{studio_id}/members", headers=headers).json()}
    javier = client.get(f"/v1/studios/{studio_id}/drill/{members['Javier Molina']['user_id']}", headers=headers).json()
    assert javier["production"]["alone"] == [] and javier["production"]["double_key"]
    assert javier["reachable"] >= 2
    drift = client.get(f"/v1/studios/{studio_id}/access-drift", headers=headers).json()
    assert [i["kind"] for i in drift["items"]] == ["expires_changed"] and drift["agreed_by"]["name"] == "Lucía Ortega"
    assert client.post(
        f"/v1/studios/{studio_id}/storage/cleanup", json={"keep_builds": 1}, headers=headers
    ).status_code in (
        403,
        409,
    )
    assert client.get(f"/v1/studios/{studio_id}/audit/verify", headers=headers).json()["ok"]
