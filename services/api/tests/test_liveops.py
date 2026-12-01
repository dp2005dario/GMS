from tests.conftest import OWNER_URL, as_user, sql

LEAD = as_user("lead@liveops.dev")
SECOND = as_user("segunda@liveops.dev")
DEV = as_user("dev@liveops.dev")

PARAMETERS = [
    {
        "key": "boss_damage",
        "label": "Daño del jefe",
        "unit": "pts",
        "min_value": 0,
        "max_value": 200,
        "safe_min": 30,
        "safe_max": 80,
        "default_value": 40,
    },
    {
        "key": "enemy_speed",
        "label": "Velocidad de enemigos",
        "min_value": 0.5,
        "max_value": 3,
        "safe_min": 0.8,
        "safe_max": 1.6,
        "default_value": 1.0,
    },
    {
        "key": "double_xp",
        "label": "Doble experiencia",
        "type": "boolean",
        "default_value": False,
        "critical": True,
    },
]


def setup(client, name):
    studio = client.post("/v1/studios", json={"name": name}, headers=LEAD).json()
    game = client.post(
        f"/v1/studios/{studio['id']}/games", json={"name": "Arena", "platforms": ["web"]}, headers=LEAD
    ).json()
    base = f"/v1/studios/{studio['id']}/games/{game['id']}"
    assert client.put(f"{base}/parameters", json=PARAMETERS, headers=LEAD).status_code == 200
    return studio, game, base


def add_member(studio_id, email, role):
    user = sql(OWNER_URL, "SELECT id FROM users WHERE email = $1", email)
    if not user:
        sql(
            OWNER_URL,
            "INSERT INTO users (id, email, display_name) VALUES (gen_random_uuid(), $1, 'x')",
            email,
        )
        user = sql(OWNER_URL, "SELECT id FROM users WHERE email = $1", email)
    sql(
        OWNER_URL,
        "INSERT INTO memberships (id, studio_id, user_id, role) VALUES (gen_random_uuid(), $1, $2, $3)",
        studio_id,
        user[0]["id"],
        role,
    )


def test_defaults_are_live_before_any_change(client):
    _, _, base = setup(client, "LiveOps Uno")
    config = client.get(f"{base}/environments/prod/config", headers=LEAD).json()
    assert config["values"] == {"boss_damage": 40, "enemy_speed": 1.0, "double_xp": False}
    assert config["active"] is None


def test_change_inside_safe_corridor_applies_instantly(client):
    _, _, base = setup(client, "LiveOps Dos")
    response = client.post(f"{base}/environments/prod/config", json={"changes": {"boss_damage": 55}}, headers=LEAD)
    assert response.status_code == 201
    version = response.json()
    assert version["status"] == "active" and version["number"] == 1
    assert version["changes"] == {"boss_damage": {"from": 40, "to": 55}}
    values = client.get(f"{base}/environments/prod/config", headers=LEAD).json()["values"]
    assert values["boss_damage"] == 55
    # Los entornos son independientes
    assert client.get(f"{base}/environments/dev/config", headers=LEAD).json()["values"]["boss_damage"] == 40


def test_hard_limits_are_rejected(client):
    _, _, base = setup(client, "LiveOps Tres")
    response = client.post(f"{base}/environments/prod/config", json={"changes": {"boss_damage": 500}}, headers=LEAD)
    assert response.status_code == 422
    assert "máximo" in response.json()["detail"]
    bad_type = client.post(f"{base}/environments/prod/config", json={"changes": {"double_xp": 3}}, headers=LEAD)
    assert bad_type.status_code == 422


def test_outside_corridor_needs_reason_and_a_second_person(client):
    studio, _, base = setup(client, "LiveOps Cuatro")
    url = f"{base}/environments/prod/config"
    assert client.post(url, json={"changes": {"boss_damage": 120}}, headers=LEAD).status_code == 422  # sin motivo

    proposal = client.post(url, json={"changes": {"boss_damage": 120}, "reason": "Evento hardcore"}, headers=LEAD)
    assert proposal.status_code == 201
    version = proposal.json()
    assert version["status"] == "pending"
    assert "corredor seguro" in version["needs_approval_because"]
    assert client.get(url, headers=LEAD).json()["values"]["boss_damage"] == 40  # aún no se aplica

    # Quien propone no puede aprobarse a sí mismo
    assert client.post(f"{base}/config/{version['id']}/approve", headers=LEAD).status_code == 403
    add_member(studio["id"], "segunda@liveops.dev", "admin")
    approved = client.post(f"{base}/config/{version['id']}/approve", headers=SECOND)
    assert approved.status_code == 200 and approved.json()["status"] == "active"
    assert client.get(url, headers=LEAD).json()["values"]["boss_damage"] == 120


def test_critical_parameter_always_needs_double_key(client):
    _, _, base = setup(client, "LiveOps Cinco")
    response = client.post(
        f"{base}/environments/prod/config",
        json={"changes": {"double_xp": True}, "reason": "Finde XP"},
        headers=LEAD,
    )
    assert response.json()["status"] == "pending"
    assert "crítico" in response.json()["needs_approval_because"]


def test_stale_proposal_cannot_be_approved(client):
    studio, _, base = setup(client, "LiveOps Seis")
    add_member(studio["id"], "segunda@liveops.dev", "admin")
    url = f"{base}/environments/prod/config"
    stale = client.post(url, json={"changes": {"boss_damage": 150}, "reason": "x"}, headers=LEAD).json()
    client.post(url, json={"changes": {"enemy_speed": 1.2}}, headers=LEAD)  # cambio posterior, activo
    assert client.post(f"{base}/config/{stale['id']}/approve", headers=SECOND).status_code == 409


def test_revert_restores_previous_values_instantly(client):
    _, _, base = setup(client, "LiveOps Siete")
    url = f"{base}/environments/prod/config"
    client.post(url, json={"changes": {"boss_damage": 50}}, headers=LEAD)  # v1
    client.post(url, json={"changes": {"boss_damage": 70, "enemy_speed": 1.5}}, headers=LEAD)  # v2
    reverted = client.post(f"{url}/revert", json={"to_number": 1}, headers=LEAD)
    assert reverted.status_code == 200
    assert reverted.json()["number"] == 3 and reverted.json()["status"] == "active"
    values = client.get(url, headers=LEAD).json()["values"]
    assert values["boss_damage"] == 50 and values["enemy_speed"] == 1.0
    history = client.get(f"{url}/history", headers=LEAD).json()
    assert [v["status"] for v in history] == ["active", "superseded", "superseded"]


def test_developers_operate_but_cannot_approve_or_define(client):
    studio, _, base = setup(client, "LiveOps Ocho")
    add_member(studio["id"], "dev@liveops.dev", "developer")
    url = f"{base}/environments/prod/config"
    assert client.post(url, json={"changes": {"boss_damage": 45}}, headers=DEV).status_code == 201
    assert client.put(f"{base}/parameters", json=PARAMETERS, headers=DEV).status_code == 403
    pending = client.post(url, json={"changes": {"double_xp": True}, "reason": "x"}, headers=DEV).json()
    assert client.post(f"{base}/config/{pending['id']}/approve", headers=DEV).status_code == 403
    assert client.post(f"{base}/config/{pending['id']}/approve", headers=LEAD).status_code == 200


def test_game_reads_live_config_with_its_environment_key(client):
    _, _, base = setup(client, "LiveOps Nueve")
    created = client.post(f"{base}/environments/prod/keys", json={"label": "Demo web"}, headers=LEAD).json()
    key = created["key"]
    assert key.startswith("gms_prod_")
    assert "key" not in client.get(f"{base}/environments/prod/keys", headers=LEAD).json()[0]  # nunca se vuelve a ver

    first = client.get("/v1/runtime/config", headers={"X-GMS-Key": key})
    assert first.status_code == 200
    assert first.json() == {
        "game": "arena",
        "environment": "prod",
        "version": 0,
        "values": {"boss_damage": 40, "enemy_speed": 1.0, "double_xp": False},
    }
    etag = first.headers["etag"]
    assert client.get("/v1/runtime/config", headers={"X-GMS-Key": key, "If-None-Match": etag}).status_code == 304

    client.post(f"{base}/environments/prod/config", json={"changes": {"boss_damage": 60}}, headers=LEAD)
    changed = client.get("/v1/runtime/config", headers={"X-GMS-Key": key, "If-None-Match": etag})
    assert changed.status_code == 200 and changed.json()["values"]["boss_damage"] == 60

    client.post(f"{base}/keys/{created['id']}/revoke", headers=LEAD)
    assert client.get("/v1/runtime/config", headers={"X-GMS-Key": key}).status_code == 401


def test_bad_or_foreign_keys_are_rejected(client):
    _, _, base_a = setup(client, "LiveOps Diez")
    key = client.post(f"{base_a}/environments/dev/keys", json={"label": "x"}, headers=LEAD).json()["key"]
    forged = key[:-4] + "AAAA"
    for bad in ("", "nada", "gms_prod_noesuuid_x", forged):
        assert client.get("/v1/runtime/config", headers={"X-GMS-Key": bad}).status_code == 401
