import asyncpg
import pytest

from tests.conftest import APP_URL, OWNER_URL, as_user, sql

ANA = as_user("ana@cronos.dev")
BRUNO = as_user("bruno@otro.dev")


def create_studio(client, headers, name):
    response = client.post("/v1/studios", json={"name": name}, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def create_game(client, headers, studio_id, **body):
    payload = {"name": "Ecos del Vacío", "engine": "godot", "platforms": ["steam", "web"]} | body
    return client.post(f"/v1/studios/{studio_id}/games", json=payload, headers=headers)


def test_requires_identity(client):
    assert client.get("/v1/studios").status_code == 401


def test_create_and_list_studio(client):
    studio = create_studio(client, ANA, "Estudio Cronos")
    assert studio["slug"] == "estudio-cronos"
    assert studio["role"] == "owner"
    mine = client.get("/v1/studios", headers=ANA).json()
    assert [s["slug"] for s in mine] == ["estudio-cronos"]


def test_duplicate_studio_slug_conflicts(client):
    create_studio(client, ANA, "Nebulosa Games")
    response = client.post("/v1/studios", json={"name": "Nebulosa Games"}, headers=BRUNO)
    assert response.status_code == 409


def test_game_gets_three_environments_and_platforms(client):
    studio = create_studio(client, ANA, "Faro Interactive")
    response = create_game(client, ANA, studio["id"], platforms=["web", "steam", "web"])
    assert response.status_code == 201, response.text
    game = response.json()
    assert game["slug"] == "ecos-del-vacio"
    assert game["platforms"] == ["steam", "web"]
    assert sorted(e["name"] for e in game["environments"]) == ["dev", "prod", "qa"]
    assert create_game(client, ANA, studio["id"]).status_code == 409


def test_other_studios_are_invisible(client):
    studio = create_studio(client, ANA, "Secreto Studios")
    create_game(client, ANA, studio["id"])
    assert all(s["id"] != studio["id"] for s in client.get("/v1/studios", headers=BRUNO).json())
    assert client.get(f"/v1/studios/{studio['id']}/games", headers=BRUNO).status_code == 404
    assert create_game(client, BRUNO, studio["id"], name="Intruso").status_code == 404


def test_rls_isolates_studios_inside_postgres(client):
    """Aunque una consulta olvide el WHERE, la base solo devuelve filas del estudio activo."""
    studio_a = create_studio(client, ANA, "Alfa Juegos")
    create_game(client, ANA, studio_a["id"], name="Juego Alfa")
    studio_b = create_studio(client, BRUNO, "Beta Juegos")

    rows_b = sql(APP_URL, "SELECT name FROM games", context={"studio_id": studio_b["id"]})
    assert rows_b == []
    rows_a = sql(APP_URL, "SELECT name FROM games", context={"studio_id": studio_a["id"]})
    assert [r["name"] for r in rows_a] == ["Juego Alfa"]
    assert sql(APP_URL, "SELECT name FROM games") == []  # sin contexto, nada


def test_audit_chain_verifies_and_detects_tampering(client):
    studio = create_studio(client, ANA, "Crónica Labs")
    create_game(client, ANA, studio["id"], name="Primer Juego")
    url = f"/v1/studios/{studio['id']}/audit"

    log = client.get(url, headers=ANA).json()
    assert [e["action"] for e in log] == ["game.created", "studio.created"]
    assert client.get(f"{url}/verify", headers=ANA).json() == {
        "ok": True,
        "entries": 2,
        "broken_at": None,
        "head": log[0]["hash"],
    }

    # Alguien con acceso total a la base reescribe la primera entrada…
    sql(
        OWNER_URL,
        'UPDATE audit_log SET data = \'{"name": "otro"}\' WHERE studio_id = $1 AND seq = 1',
        studio["id"],
    )
    result = client.get(f"{url}/verify", headers=ANA).json()
    assert result["ok"] is False
    assert result["broken_at"] == 1


def test_app_role_cannot_rewrite_history(client):
    studio = create_studio(client, ANA, "Inmutable SA")
    for query in ("UPDATE audit_log SET action = 'x'", "DELETE FROM audit_log"):
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            sql(APP_URL, query, context={"studio_id": studio["id"]})


def test_only_admins_create_games_and_verify(client):
    studio = create_studio(client, ANA, "Roles y Permisos")
    viewer = sql(OWNER_URL, "SELECT id FROM users WHERE email = 'bruno@otro.dev'")[0]["id"]
    sql(
        OWNER_URL,
        "INSERT INTO memberships (id, studio_id, user_id, role) VALUES (gen_random_uuid(), $1, $2, 'viewer')",
        studio["id"],
        viewer,
    )
    assert client.get(f"/v1/studios/{studio['id']}/games", headers=BRUNO).status_code == 200
    assert create_game(client, BRUNO, studio["id"]).status_code == 403
    assert client.get(f"/v1/studios/{studio['id']}/audit/verify", headers=BRUNO).status_code == 403


def test_owner_can_rename_studio_and_it_is_audited(client):
    studio = create_studio(client, ANA, "Nombre Provisional")
    response = client.patch(f"/v1/studios/{studio['id']}", json={"name": "Estudio Definitivo"}, headers=ANA)
    assert response.status_code == 200
    assert response.json()["name"] == "Estudio Definitivo"
    assert response.json()["slug"] == "nombre-provisional"  # el identificador no cambia
    log = client.get(f"/v1/studios/{studio['id']}/audit", headers=ANA).json()
    assert log[0]["action"] == "studio.updated"
    assert log[0]["data"] == {"name": {"from": "Nombre Provisional", "to": "Estudio Definitivo"}}
    assert (
        client.patch(f"/v1/studios/{studio['id']}", json={"name": "Hackeado"}, headers=BRUNO).status_code
        == 404
    )
