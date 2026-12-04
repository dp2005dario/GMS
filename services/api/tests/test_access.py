"""Personas y accesos (pantalla 9, bloque 6.4): zonas del edificio, presencia voluntaria, kit de bienvenida, limpieza de
permisos, salida segura, guardián de producción, invitaciones por correo, almacenamiento y conexiones."""

import asyncio
import json
import os
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from app import mailer, people
from app.permissions import PERMISSIONS, READ_ONLY, ZONES, allowed, zone_state
from tests.conftest import FAKE_STORAGE, OWNER_URL, sql
from tests.test_builds import OWNER, register, setup_game, upload
from tests.test_team import join, user, user_id

ROLES = ("owner", "admin", "developer", "qa", "artist", "viewer")
NOW = datetime(2026, 12, 4, 12, tzinfo=UTC)


# ---------- Zonas del edificio (sin base de datos) ----------


def test_every_permission_that_changes_something_opens_exactly_one_zone():
    zoned = [k for z in ZONES for k in z.permissions]
    assert len(zoned) == len(set(zoned))
    assert set(zoned) == {p.key for p in PERMISSIONS} - READ_ONLY


@pytest.mark.parametrize("role", ROLES)
@pytest.mark.parametrize("limited", [False, True])
def test_the_access_simulator_is_the_permission_matrix(role, limited):
    """Lo que ilumina el edificio sale de la misma tabla que aplica la API."""
    for zone in ZONES:
        state = zone_state(zone, role, limited=limited)
        opens = any(allowed(k, role, limited=limited) for k in zone.permissions)
        assert (state == "open") == opens
        assert state in ("open", "read")  # todo miembro ve sus juegos: cerrada solo si no hay acceso


def test_the_building_comes_with_the_matrix(client):
    zones = client.get("/v1/permissions").json()["zones"]
    assert [z["label"] for z in zones] == ["Producción", "LiveOps", "Programación", "Arte", "QA"]
    assert "deploys.approve" in zones[0]["permissions"]


# ---------- Limpieza de permisos (sin base de datos) ----------


def access(role, *, uses=None, joined=90, reviewed=None, until=None, limited=False):
    return people.MemberAccess(
        user_id=role,
        name=role.title(),
        role=role,
        limited=limited,
        joined_at=NOW - timedelta(days=joined),
        expires_at=NOW + timedelta(days=until) if until is not None else None,
        reviewed_at=NOW - timedelta(days=reviewed) if reviewed is not None else None,
        uses={k: NOW - timedelta(days=d) for k, d in (uses or {}).items()},
    )


def test_unused_access_is_counted_by_zone_with_a_lighter_role_when_there_is_one():
    review = people.access_review(
        [
            # Un artista que no ha subido nada en 45 días: le basta con lectura
            access("artist", uses={"assets.upload": 45}),
            # Desarrollo que solo compila: Arte, LiveOps y QA sin usar, pero ningún rol más ligero abre Programación
            access("developer", uses={"builds.upload": 2}),
            # Recién llegado, revisado hace poco y propietario: no se miran
            access("qa", joined=5),
            access("admin", reviewed=3),
            access("owner"),
        ],
        NOW,
    )
    items = {i["user_id"]: i for i in review["items"]}
    assert items["artist"]["zones"] == ["arte"] and items["artist"]["suggestion"] == "viewer"
    assert set(items["developer"]["zones"]) == {"liveops", "arte", "qa"}
    assert items["developer"]["suggestion"] is None
    assert set(items) == {"artist", "developer"} and review["unused"] == 4


def test_passes_about_to_end_are_flagged_and_expired_ones_ignored():
    review = people.access_review(
        [access("artist", until=3, limited=True, joined=10), access("qa", until=-1, limited=True, joined=60)], NOW
    )
    assert [(i["kind"], i["user_id"]) for i in review["items"]] == [("expiring", "artist")]


def test_presence_is_only_what_the_person_shared_and_it_fades():
    assert people.presence_of("available", NOW + timedelta(hours=1), NOW) == "available"
    assert people.presence_of("available", NOW - timedelta(minutes=1), NOW) is None
    assert people.presence_of("dormido", NOW + timedelta(hours=1), NOW) is None


def test_the_welcome_kit_ticks_steps_from_what_was_really_done():
    kit = people.kit("developer", limited=False, done={"cli.login"}, used={"builds.upload"}, has_photo=True)
    done = {s["key"] for s in kit["steps"] if s["done"]}
    assert done == {"perfil.foto", "cli.login", "builds.upload"}
    assert kit["total"] == len(kit["steps"]) and kit["done"] == 3
    assert {z["key"]: z["state"] for z in kit["zones"]}["produccion"] == "read"


# ---------- Con la API ----------


@pytest.fixture
def team(client, request):
    """Estudio con propietaria, una admin y un artista (entrados por invitación)."""
    tag = request.node.name.replace("_", "")[-24:]
    owner = user(f"prop-{tag}")
    studio = client.post("/v1/studios", json={"name": f"Accesos {tag}"}, headers=owner).json()
    admin, artist = user(f"admin-{tag}"), user(f"arte-{tag}")
    join(client, admin, studio["id"], owner, role="admin")
    join(client, artist, studio["id"], owner, role="artist")
    return {"id": studio["id"], "owner": owner, "admin": admin, "artist": artist, "tag": tag}


def test_presence_is_voluntary_and_shows_in_the_team(client, team):
    assert client.put("/v1/me/presence", json={"status": "volando"}, headers=team["artist"]).status_code == 422
    assert client.put("/v1/me/presence", json={"status": "busy", "hours": 2}, headers=team["artist"]).status_code == 200
    members = {
        m["email"].split("@")[0]: m
        for m in client.get(f"/v1/studios/{team['id']}/members", headers=team["owner"]).json()
    }
    assert members[f"arte-{team['tag']}"]["presence"] == "busy"
    assert members[f"admin-{team['tag']}"]["presence"] is None  # no la compartió
    client.put("/v1/me/presence", json={"status": None}, headers=team["artist"])
    assert client.get("/v1/me/presence", headers=team["artist"]).json()["presence"] is None


def test_using_a_permission_is_noted_from_the_chronicle(client):
    url, studio = setup_game(client, "Uso de permisos", platforms=("web",))
    ticket = register(client, url, platform="web").json()
    upload(ticket)
    client.post(f"{url}/{ticket['build']['id']}/complete", headers=OWNER)
    rows = sql(OWNER_URL, "SELECT permission FROM permission_uses WHERE studio_id = $1", uuid.UUID(studio["id"]))
    assert {r["permission"] for r in rows} >= {"builds.upload", "games.manage"}


def test_welcome_kit_and_its_manual_steps(client, team):
    base = f"/v1/studios/{team['id']}/kit"
    kit = client.get(base, headers=team["artist"]).json()
    assert kit["role"] == "artist" and not kit["template"]
    assert client.put(f"{base}/assets.upload", json={"done": True}, headers=team["artist"]).status_code == 404
    marked = client.put(f"{base}/cli.login", json={"done": True}, headers=team["artist"]).json()
    assert next(s for s in marked["steps"] if s["key"] == "cli.login")["done"]
    # La plantilla de otro rol es para quien invita
    assert client.get(f"{base}?role=qa", headers=team["artist"]).status_code == 403
    assert client.get(f"{base}?role=qa", headers=team["owner"]).json()["template"] is True


def test_access_review_and_keeping_someone_as_is(client, team):
    url = f"/v1/studios/{team['id']}"
    artist = user_id(f"arte-{team['tag']}")
    assert client.get(f"{url}/access-review", headers=team["artist"]).status_code == 403
    # Sin uso y en el equipo desde hace 2 meses
    sql(
        OWNER_URL,
        "UPDATE memberships SET created_at = now() - interval '60 days' WHERE user_id = $1",
        uuid.UUID(artist),
    )
    review = client.get(f"{url}/access-review", headers=team["owner"]).json()
    item = next(i for i in review["items"] if i["user_id"] == artist)
    assert item["zone_labels"] == ["Arte"] and item["suggestion_label"] == "Lectura"
    assert client.post(f"{url}/members/{artist}/reviewed", headers=team["admin"]).status_code == 204
    review = client.get(f"{url}/access-review", headers=team["owner"]).json()
    assert artist not in [i["user_id"] for i in review["items"]]


def _asset(studio_id: str, owner: str, name: str) -> str:
    asset_id = uuid.uuid4()
    sql(
        OWNER_URL,
        "INSERT INTO assets (id, studio_id, name, slug, kind, review_status, current_version, platform_status,"
        " tags, created_by, owner_id) VALUES ($1, $2, $3, $4, 'prop', 'wip', 0, '{}', '{}', $5, $5)",
        asset_id,
        uuid.UUID(studio_id),
        name,
        name.lower().replace(" ", "-"),
        uuid.UUID(owner),
    )
    return str(asset_id)


def test_safe_exit_revokes_and_hands_over_without_erasing_authorship(client, team):
    url = f"/v1/studios/{team['id']}"
    artist, admin = user_id(f"arte-{team['tag']}"), user_id(f"admin-{team['tag']}")
    asset = _asset(team["id"], artist, "Cofre de roble")
    plan = client.get(f"{url}/members/{artist}/offboarding", headers=team["owner"]).json()
    assert [a["name"] for a in plan["assets"]] == ["Cofre de roble"]
    assert admin in [c["user_id"] for c in plan["reassign_to"]]
    # Sin decir quién se queda sus assets no se hace
    assert client.post(f"{url}/members/{artist}/offboarding", json={}, headers=team["owner"]).status_code == 422
    done = client.post(f"{url}/members/{artist}/offboarding", json={"reassign_to": admin}, headers=team["owner"])
    assert done.status_code == 204
    row = sql(OWNER_URL, "SELECT created_by, owner_id FROM assets WHERE id = $1", uuid.UUID(asset))[0]
    assert str(row["created_by"]) == artist and str(row["owner_id"]) == admin
    assert client.get(f"/v1/studios/{team['id']}/games", headers=team["artist"]).status_code == 404
    last = client.get(f"{url}/audit?limit=1", headers=team["owner"]).json()[0]
    assert last["action"] == "member.offboarded" and last["data"]["assets"] == 1
    assert client.get(f"{url}/audit/verify", headers=team["owner"]).json()["ok"]


def test_an_expired_pass_hands_its_deliveries_to_whoever_invited(client, team):
    from app.demo import _system_sessionmaker
    from app.routers.access import expire_passes

    artist = user_id(f"arte-{team['tag']}")
    owner = user_id(f"prop-{team['tag']}")
    asset = _asset(team["id"], artist, "Esqueleto jefe")
    sql(
        OWNER_URL, "UPDATE memberships SET expires_at = now() - interval '1 hour' WHERE user_id = $1", uuid.UUID(artist)
    )

    async def run():
        async with _system_sessionmaker()() as session, session.begin():
            return await expire_passes(session)

    assert asyncio.run(run()) >= 1
    assert str(sql(OWNER_URL, "SELECT owner_id FROM assets WHERE id = $1", uuid.UUID(asset))[0]["owner_id"]) == owner
    assert asyncio.run(run()) == 0  # ya no le queda nada que traspasar


def test_production_guard_asks_for_a_second_key(client):
    url, studio = setup_game(client, "Guardián", platforms=("web",))
    game_base = url.rsplit("/builds", 1)[0]
    deploys = f"{game_base}/environments/prod/deploys"
    second = user("segunda-llave")
    join(client, second, studio["id"], OWNER, role="admin")

    rule = f"/v1/studios/{studio['id']}/guard/deploys.production"
    assert client.put(rule, json={"approvals": 2}, headers=second).status_code == 403  # solo el propietario
    assert (
        client.put(
            f"/v1/studios/{studio['id']}/guard/liveops.critical", json={"approvals": 1}, headers=OWNER
        ).status_code
        == 409
    )
    assert client.put(rule, json={"approvals": 2}, headers=OWNER).status_code == 200

    def build(version):
        ticket = register(client, url, platform="web", version=version).json()
        upload(ticket)
        client.post(f"{url}/{ticket['build']['id']}/complete", headers=OWNER)
        return ticket["build"]["number"]

    asked = client.post(f"{deploys}/rollouts", json={"build_number": build("1.0.0")}, headers=OWNER).json()
    assert asked["status"] == "awaiting" and asked["percent"] == 0
    guard = client.get(f"/v1/studios/{studio['id']}/guard", headers=OWNER).json()
    pending = guard["pending"][0]
    assert pending["kind"] == "deploy" and not pending["can_approve"]
    assert [a["name"] for a in pending["approvers"]] == ["Segunda-Llave"]
    approval = f"{deploys}/rollouts/{asked['id']}/approval"
    assert client.post(approval, json={"approve": True}, headers=OWNER).status_code == 403  # la suya no vale
    first = client.post(approval, json={"approve": True}, headers=second).json()
    assert first["status"] == "completed" and first["approved_by"] == "Segunda-Llave"

    # La siguiente versión: rechazada, no llega a nadie
    asked = client.post(f"{deploys}/rollouts", json={"build_number": build("1.1.0")}, headers=OWNER).json()
    rejected = client.post(f"{deploys}/rollouts/{asked['id']}/approval", json={"approve": False}, headers=second)
    assert rejected.json()["status"] == "cancelled"
    # Y en dev no hace falta segunda llave
    dev = f"{game_base}/environments/dev/deploys"
    assert client.post(f"{dev}/rollouts", json={"build_number": 2}, headers=OWNER).json()["status"] == "completed"


def test_invitations_by_email(client, team, monkeypatch):
    sent = []

    async def fake_send(msg):
        sent.append(msg)

    url = f"/v1/studios/{team['id']}/invitations"
    body = {"role": "artist", "email": "laura@ejemplo.test", "task": "Texturas del circuito"}
    monkeypatch.setattr(mailer.settings, "smtp_host", None)
    assert client.post(url, json=body, headers=team["owner"]).json()["email_status"] == "disabled"
    monkeypatch.setattr(mailer.settings, "smtp_host", "mail")
    monkeypatch.setattr(mailer, "send", fake_send)
    created = client.post(url, json=body, headers=team["owner"]).json()
    assert created["email_status"] == "sent" and created["sent_to"] == "laura@ejemplo.test"
    text = sent[0].get_body(("plain",)).get_content()
    assert created["path"] in text and "Texturas del circuito" in text
    assert client.post(url, json=body | {"email": "no es un email"}, headers=team["owner"]).status_code == 422


def test_storage_is_measured_by_type(client, team):
    prefix = f"studios/{team['id']}"
    FAKE_STORAGE.objects |= {
        f"{prefix}/games/g/builds/1/web.bin": 3_000,
        f"{prefix}/assets/a/v1/original.glb": 2_000,
        f"{prefix}/games/g/reports/1/voice": 500,
        f"{prefix}/games/g/reports/1/replay.json": 100,
    }
    usage = client.get(f"/v1/studios/{team['id']}/storage", headers=team["artist"]).json()
    by = {t["key"]: t["bytes"] for t in usage["by_type"]}
    assert by == {"builds": 3_000, "assets": 2_000, "audio": 500, "qa": 100}
    assert usage["used_bytes"] == 5_600 and usage["quota_bytes"] == 25 * 1024**3


def test_connections_tell_what_stops_working(client, team):
    conns = client.get(f"/v1/studios/{team['id']}/connections", headers=team["artist"]).json()["connections"]
    by = {c["key"]: c for c in conns}
    assert set(by) == {"identidad", "almacenamiento", "correo", "ia", "trazas"}
    assert by["ia"]["state"] == "down" and "notas de voz" in by["ia"]["breaks"]  # en los tests no hay worker de IA
    assert by["identidad"]["state"] == "off"  # sin URL configurada no se pinta «Conectado»


def test_the_demo_has_the_screen_of_the_settled_image(client):
    from app import demo
    from tests.test_demo_assets import visitor

    asyncio.run(demo.ensure_seeded(force=True))
    headers, studio_id = visitor(client)
    members = {m["name"]: m for m in client.get(f"/v1/studios/{studio_id}/members", headers=headers).json()}
    sara = members["Sara Gil"]
    assert sara["task"] == "Animaciones del jefe final" and sara["games"] == ["Cripta Cronos"]
    assert (
        members["Noelia Ruiz"]["title"] == "Directora creativa" and members["Jorge Prieto"]["presence"] == "available"
    )
    assert members["Ana Torres"]["presence"] is None
    guard = client.get(f"/v1/studios/{studio_id}/guard", headers=headers).json()
    deploy = next(p for p in guard["pending"] if p["kind"] == "deploy")
    assert deploy["requested_by"]["name"] == "Jorge Prieto" and deploy["can_approve"]
    assert "Noelia Ruiz" in [a["name"] for a in deploy["approvers"]]
    review = client.get(f"/v1/studios/{studio_id}/access-review", headers=headers).json()
    assert review["unused"] == 2
    assert client.get(f"/v1/studios/{studio_id}/audit/verify", headers=headers).json()["ok"]


def test_the_ai_worker_service_answers(monkeypatch):
    """La telemetría nativa de FastAPI tumbaba el servicio interno del worker de IA (500 en todo): lo vio la
    comprobación de conexiones de la pantalla 9."""
    from fastapi.testclient import TestClient

    from app.workers.main import embed_app

    with TestClient(embed_app({})) as worker:
        response = worker.get("/health")
    assert response.status_code == 200 and response.json() == {"ok": True, "clip": False}


FIXTURE = Path(__file__).resolve().parents[3] / "apps" / "web" / "src" / "fixtures" / "permissions.json"


def permissions_fixture() -> dict:
    """La matriz y el estado de cada planta por rol, tal como los calcula la API. La web lo comprueba con vitest."""
    from app.permissions import matrix

    return {
        "matrix": matrix(),
        "zone_states": {
            role: {
                ("pass" if limited else "full"): {z.key: zone_state(z, role, limited=limited) for z in ZONES}
                for limited in (False, True)
            }
            for role in ROLES
        },
    }


def test_the_web_simulator_fixture_is_up_to_date():
    """Si cambia la matriz: GMS_WRITE_FIXTURE=1 pytest tests/test_access.py -k fixture"""
    expected = permissions_fixture()
    if os.environ.get("GMS_WRITE_FIXTURE"):
        FIXTURE.parent.mkdir(parents=True, exist_ok=True)
        FIXTURE.write_text(json.dumps(expected, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    assert json.loads(FIXTURE.read_text(encoding="utf-8")) == expected
