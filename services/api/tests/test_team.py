"""Equipo: invitaciones por enlace, pases de freelance (por juegos y con fecha), roles, crónica y matriz de permisos."""

import hashlib

import pytest

from app.permissions import PERMISSIONS, roles_for
from app.routers.team import visible_to_pass
from tests.conftest import APP_URL, OWNER_URL, as_user, sql
from tests.test_core import create_game, create_studio

ROLES = ("owner", "admin", "developer", "qa", "artist", "viewer")


def user(name: str) -> dict:
    return as_user(f"{name}@equipo.test")


def user_id(name: str) -> str:
    return str(sql(OWNER_URL, "SELECT id FROM users WHERE email = $1", f"{name}@equipo.test")[0]["id"])


def invite(client, headers, studio_id, **body) -> dict:
    response = client.post(f"/v1/studios/{studio_id}/invitations", json={"role": "developer"} | body, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def join(client, headers, studio_id, owner, **body) -> dict:
    """Invita y acepta: el camino real para entrar en un estudio."""
    token = invite(client, owner, studio_id, **body)["token"]
    client.get("/v1/me", headers=headers)  # crea el usuario
    response = client.post("/v1/invitations/accept", json={"token": token}, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


@pytest.fixture
def studio(client, request):
    """Un estudio con dos juegos, propiedad de «dueña-<test>»."""
    tag = request.node.name.replace("_", "")[-30:]
    owner = user(f"duena-{tag}")
    studio = create_studio(client, owner, f"Equipo {tag}")
    a = create_game(client, owner, studio["id"], name="Juego A").json()
    b = create_game(client, owner, studio["id"], name="Juego B").json()
    return {"id": studio["id"], "owner": owner, "tag": tag, "a": a, "b": b}


def test_an_invitation_link_lets_someone_join_once(client, studio):
    created = invite(client, studio["owner"], studio["id"], role="qa", note="Noelia, QA")
    token = created["token"]
    assert token.startswith("gmsinv_") and created["path"] == f"/invitacion#t={token}"
    assert created["status"] == "pending"

    # Sin cuenta todavía: el enlace dice a qué estudio y con qué rol
    preview = client.post("/v1/invitations/preview", json={"token": token}).json()
    assert preview["studio"].startswith("Equipo") and preview["role_label"] == "QA" and preview["status"] == "pending"

    noelia = user(f"noelia-{studio['tag']}")
    client.get("/v1/me", headers=noelia)
    joined = client.post("/v1/invitations/accept", json={"token": token}, headers=noelia)
    assert joined.status_code == 200 and joined.json()["role"] == "qa"
    assert studio["id"] in [s["id"] for s in client.get("/v1/studios", headers=noelia).json()]

    # De un solo uso
    other = user(f"otra-{studio['tag']}")
    client.get("/v1/me", headers=other)
    again = client.post("/v1/invitations/accept", json={"token": token}, headers=other)
    assert again.status_code == 410 and "ya se usó" in again.json()["detail"]

    members = client.get(f"/v1/studios/{studio['id']}/members", headers=studio["owner"]).json()
    noelia_row = next(m for m in members if m["email"].startswith("noelia-"))
    assert noelia_row["role"] == "qa" and noelia_row["note"] == "Noelia, QA" and noelia_row["invited_by"]

    # La base guarda el sha256, nunca el secreto; la crónica tampoco lo tiene
    stored = sql(OWNER_URL, "SELECT token_hash FROM invitations WHERE id = $1", created["id"])[0]["token_hash"]
    assert stored == hashlib.sha256(token.encode()).hexdigest()
    audit = client.get(f"/v1/studios/{studio['id']}/audit", headers=studio["owner"]).json()
    assert token not in str(audit)
    assert {"invitation.created", "member.joined"} <= {e["action"] for e in audit}


def test_revoked_expired_and_unknown_links_do_not_work(client, studio):
    newcomer = user(f"nuevo-{studio['tag']}")
    client.get("/v1/me", headers=newcomer)

    revoked = invite(client, studio["owner"], studio["id"])
    response = client.delete(f"/v1/studios/{studio['id']}/invitations/{revoked['id']}", headers=studio["owner"])
    assert response.status_code == 200 and response.json()["status"] == "revoked"
    accept = client.post("/v1/invitations/accept", json={"token": revoked["token"]}, headers=newcomer)
    assert accept.status_code == 410 and "revocado" in accept.json()["detail"]

    expired = invite(client, studio["owner"], studio["id"])
    sql(OWNER_URL, "UPDATE invitations SET expires_at = now() - interval '1 minute' WHERE id = $1", expired["id"])
    accept = client.post("/v1/invitations/accept", json={"token": expired["token"]}, headers=newcomer)
    assert accept.status_code == 410 and "caducado" in accept.json()["detail"]
    # Una caducada ya no se revoca
    again = client.delete(f"/v1/studios/{studio['id']}/invitations/{expired['id']}", headers=studio["owner"])
    assert again.status_code == 409

    unknown = client.post("/v1/invitations/accept", json={"token": "gmsinv_" + "x" * 43}, headers=newcomer)
    assert unknown.status_code == 404
    assert studio["id"] not in [s["id"] for s in client.get("/v1/studios", headers=newcomer).json()]


def test_invitation_rules(client, studio):
    admin = user(f"admin-{studio['tag']}")
    join(client, admin, studio["id"], studio["owner"], role="admin")
    # Un admin no crea propietarios; un propietario sí
    denied = client.post(f"/v1/studios/{studio['id']}/invitations", json={"role": "owner"}, headers=admin)
    assert denied.status_code == 403
    assert invite(client, studio["owner"], studio["id"], role="owner")["role"] == "owner"
    # Un pase por juegos no puede gestionar el estudio
    limited_admin = {"role": "admin", "game_ids": [studio["a"]["id"]]}
    response = client.post(f"/v1/studios/{studio['id']}/invitations", json=limited_admin, headers=admin)
    assert response.status_code == 422
    # Ni juegos de otro estudio, ni fechas pasadas
    elsewhere = create_studio(client, user(f"ajena-{studio['tag']}"), f"Ajeno {studio['tag']}")
    foreign = create_game(client, user(f"ajena-{studio['tag']}"), elsewhere["id"], name="Ajeno").json()
    body = {"role": "artist", "game_ids": [foreign["id"]]}
    assert client.post(f"/v1/studios/{studio['id']}/invitations", json=body, headers=admin).status_code == 404
    body = {"role": "artist", "access_until": "2020-01-01T00:00:00Z"}
    assert client.post(f"/v1/studios/{studio['id']}/invitations", json=body, headers=admin).status_code == 422
    # Aceptarla siendo ya miembro: 409
    token = invite(client, studio["owner"], studio["id"])["token"]
    assert client.post("/v1/invitations/accept", json={"token": token}, headers=admin).status_code == 409


def test_a_freelance_pass_sees_only_its_games_and_ends_on_its_date(client, studio):
    iván = user(f"ivan-{studio['tag']}")
    joined = join(
        client,
        iván,
        studio["id"],
        studio["owner"],
        role="artist",
        game_ids=[studio["a"]["id"]],
        access_until="2099-01-01T00:00:00Z",
    )
    assert joined["role"] == "artist"
    mine = next(s for s in client.get("/v1/studios", headers=iván).json() if s["id"] == studio["id"])
    assert mine["game_ids"] == [studio["a"]["id"]] and mine["access_until"].startswith("2099")

    # Solo su juego, en la API…
    games = client.get(f"/v1/studios/{studio['id']}/games", headers=iván).json()
    assert [g["id"] for g in games] == [studio["a"]["id"]]
    assert client.get(f"/v1/studios/{studio['id']}/games/{studio['a']['id']}/builds", headers=iván).status_code == 200
    assert client.get(f"/v1/studios/{studio['id']}/games/{studio['b']['id']}/builds", headers=iván).status_code == 404
    # …lo del estudio entero, no
    for path in ("audit", "members", "invitations"):
        assert client.get(f"/v1/studios/{studio['id']}/{path}", headers=iván).status_code == 403, path
    # Sus assets, de su juego (sin juego serían del estudio entero)
    body = {"name": "Golem", "kind": "character", "filename": "golem.glb", "size_bytes": 1000, "sha256": "a" * 64}
    assert client.post(f"/v1/studios/{studio['id']}/assets", json=body, headers=iván).status_code == 422
    on_b = client.post(f"/v1/studios/{studio['id']}/assets", json=body | {"game_id": studio["b"]["id"]}, headers=iván)
    assert on_b.status_code == 404
    on_a = client.post(f"/v1/studios/{studio['id']}/assets", json=body | {"game_id": studio["a"]["id"]}, headers=iván)
    assert on_a.status_code == 201, on_a.text

    # …y en PostgreSQL: aunque la API olvidara filtrar, RLS solo devuelve su juego
    context = {"user_id": user_id(f"ivan-{studio['tag']}"), "studio_id": studio["id"]}
    rows = sql(APP_URL, "SELECT id FROM games", context=context)
    assert [str(r["id"]) for r in rows] == [studio["a"]["id"]]
    assert len(sql(APP_URL, "SELECT id FROM environments", context=context)) == 3

    # Al llegar la fecha, pierde el acceso solo: en la API y en la base
    sql(OWNER_URL, "UPDATE memberships SET expires_at = now() - interval '1 second' WHERE user_id = $1",
        context["user_id"])  # fmt: skip
    assert studio["id"] not in [s["id"] for s in client.get("/v1/studios", headers=iván).json()]
    assert client.get(f"/v1/studios/{studio['id']}/games", headers=iván).status_code == 404
    assert sql(APP_URL, "SELECT id FROM games", context=context) == []
    assert sql(APP_URL, "SELECT id FROM audit_log", context=context) == []
    assert sql(APP_URL, "SELECT id FROM studios", context={"user_id": context["user_id"]}) == []

    # El equipo lo ve caducado y puede renovarlo
    members = client.get(f"/v1/studios/{studio['id']}/members", headers=studio["owner"]).json()
    assert next(m for m in members if m["email"].startswith("ivan-"))["status"] == "expired"
    renewed = client.patch(
        f"/v1/studios/{studio['id']}/members/{context['user_id']}",
        json={"expires_at": "2099-06-01T00:00:00Z"},
        headers=studio["owner"],
    )
    assert renewed.status_code == 200 and renewed.json()["status"] == "active"
    assert client.get(f"/v1/studios/{studio['id']}/games", headers=iván).status_code == 200


def test_rls_also_blocks_people_who_are_not_members_at_all(client, studio):
    """Si la API fijara un estudio ajeno en el contexto, PostgreSQL no devuelve nada a quien no es miembro."""
    client.get("/v1/me", headers=user(f"intrusa-{studio['tag']}"))
    context = {"user_id": user_id(f"intrusa-{studio['tag']}"), "studio_id": studio["id"]}
    assert sql(APP_URL, "SELECT id FROM games", context=context) == []
    # Sin usuario (tareas de sistema, claves de los juegos) se sigue viendo el estudio fijado
    assert len(sql(APP_URL, "SELECT id FROM games", context={"studio_id": studio["id"]})) == 2


def test_roles_can_change_but_never_leave_the_studio_without_an_owner(client, studio):
    admin, dev = user(f"admin-{studio['tag']}"), user(f"dev-{studio['tag']}")
    join(client, admin, studio["id"], studio["owner"], role="admin")
    join(client, dev, studio["id"], studio["owner"], role="developer")
    owner_id, admin_id, dev_id = (user_id(f"{n}-{studio['tag']}") for n in ("duena", "admin", "dev"))
    url = f"/v1/studios/{studio['id']}/members"

    # Nadie cambia su propio acceso; un admin no toca a un propietario ni nombra propietarios
    assert client.patch(f"{url}/{admin_id}", json={"role": "viewer"}, headers=admin).status_code == 403
    assert client.patch(f"{url}/{owner_id}", json={"role": "admin"}, headers=admin).status_code == 403
    assert client.patch(f"{url}/{dev_id}", json={"role": "owner"}, headers=admin).status_code == 403
    assert client.delete(f"{url}/{owner_id}", headers=admin).status_code == 403
    # El admin sí cambia a quien no es propietario
    response = client.patch(f"{url}/{dev_id}", json={"role": "qa"}, headers=admin)
    assert response.status_code == 200 and response.json()["role"] == "qa"
    # Un desarrollador (ahora qa) no gestiona el equipo
    assert client.patch(f"{url}/{admin_id}", json={"role": "viewer"}, headers=dev).status_code == 403

    # El último propietario no se va ni deja de serlo
    left = client.delete(f"{url}/{owner_id}", headers=studio["owner"])
    assert left.status_code == 409 and "último propietario" in left.json()["detail"]
    # Con otro propietario, sí
    assert client.patch(f"{url}/{admin_id}", json={"role": "owner"}, headers=studio["owner"]).status_code == 200
    assert client.delete(f"{url}/{owner_id}", headers=studio["owner"]).status_code == 204
    assert studio["id"] not in [s["id"] for s in client.get("/v1/studios", headers=studio["owner"]).json()]
    # Quitar a alguien
    assert client.delete(f"{url}/{dev_id}", headers=admin).status_code == 204
    assert client.get(f"/v1/studios/{studio['id']}/games", headers=dev).status_code == 404

    actions = [e["action"] for e in client.get(f"/v1/studios/{studio['id']}/audit", headers=admin).json()]
    assert actions[:4] == ["member.removed", "member.left", "member.updated", "member.updated"]


def test_the_chronicle_is_filterable_and_names_who_did_what(client, studio):
    dev = user(f"dev-{studio['tag']}")
    join(client, dev, studio["id"], studio["owner"], role="developer")
    url = f"/v1/studios/{studio['id']}/audit"
    everything = client.get(url, headers=studio["owner"]).json()
    assert [e["seq"] for e in everything] == sorted((e["seq"] for e in everything), reverse=True)
    assert all(e["actor_name"] for e in everything)

    members = client.get(url, params={"action": "member."}, headers=studio["owner"]).json()
    assert [e["action"] for e in members] == ["member.joined"]
    games = client.get(url, params={"resource_type": "game"}, headers=studio["owner"]).json()
    assert {e["action"] for e in games} == {"game.created"}
    by_dev = client.get(url, params={"actor_id": user_id(f"dev-{studio['tag']}")}, headers=studio["owner"]).json()
    assert [e["action"] for e in by_dev] == ["member.joined"]
    page = client.get(url, params={"limit": 2}, headers=studio["owner"]).json()
    older = client.get(url, params={"limit": 2, "before": page[-1]["seq"]}, headers=studio["owner"]).json()
    assert older[0]["seq"] == page[-1]["seq"] - 1
    # Comodines de LIKE no cuelan
    assert client.get(url, params={"action": "%"}, headers=studio["owner"]).json() == []
    assert client.get(f"{url}/verify", headers=studio["owner"]).json()["ok"] is True


def test_the_permission_matrix_is_exactly_what_the_api_enforces(client, studio):
    """Una persona de cada rol prueba acciones de la matriz: 403 si y solo si la matriz dice que no."""
    matrix = client.get("/v1/permissions").json()
    assert [r["key"] for r in matrix["roles"]] == list(ROLES)
    assert {p["key"] for p in matrix["permissions"]} == {p.key for p in PERMISSIONS}

    people = {"owner": studio["owner"]}
    for role in ROLES[1:]:
        people[role] = user(f"{role}-{studio['tag']}")
        join(client, people[role], studio["id"], studio["owner"], role=role)
    s, a = studio["id"], studio["a"]["id"]
    checks = {
        "games.manage": ("post", f"/v1/studios/{s}/games", {"name": "x", "platforms": []}),
        "studio.edit": ("patch", f"/v1/studios/{s}", {"name": f"Equipo {studio['tag']}"}),
        "audit.view": ("get", f"/v1/studios/{s}/audit", None),
        "audit.verify": ("get", f"/v1/studios/{s}/audit/verify", None),
        "team.view": ("get", f"/v1/studios/{s}/members", None),
        "team.invite": ("get", f"/v1/studios/{s}/invitations", None),
        "team.manage": ("patch", f"/v1/studios/{s}/members/00000000-0000-0000-0000-000000000000", {}),
        "builds.upload": ("post", f"/v1/studios/{s}/games/{a}/builds", {}),
        "liveops.keys": ("get", f"/v1/studios/{s}/games/{a}/environments/dev/keys", None),
        "liveops.approve": ("put", f"/v1/studios/{s}/games/{a}/parameters", []),
        "assets.budgets": ("delete", f"/v1/studios/{s}/asset-budgets/prop/web", None),
        "games.view": ("get", f"/v1/studios/{s}/games/{a}", None),
    }
    for key, (method, path, body) in checks.items():
        for role, headers in people.items():
            kwargs = {"headers": headers} | ({"json": body} if body is not None else {})
            status = getattr(client, method)(path, **kwargs).status_code
            expected_allowed = role in roles_for(key)
            assert (status != 403) == expected_allowed, f"{key} · {role}: {status}"


def test_freelancers_only_get_events_about_their_games():
    ids, slugs = {"g1"}, {"juego-a"}
    assert visible_to_pass({"resource_type": "game", "resource_id": "g1", "payload": {}}, ids, slugs)
    assert not visible_to_pass({"resource_type": "game", "resource_id": "g2", "payload": {}}, ids, slugs)
    assert visible_to_pass({"resource_type": "bug_report", "payload": {"game_id": "g1"}}, ids, slugs)
    assert visible_to_pass({"resource_type": "build", "payload": {"game": "juego-a"}}, ids, slugs)
    assert not visible_to_pass({"resource_type": "build", "payload": {"game": "juego-b"}}, ids, slugs)
    # Si no dice de qué juego es (miembros, presupuestos, el estudio), un pase no lo ve
    assert not visible_to_pass({"resource_type": "member", "payload": {"name": "Ana"}}, ids, slugs)


def test_the_demo_shows_a_living_team_that_visitors_cannot_break(client):
    import asyncio

    from app import demo
    from tests.test_demo_assets import visitor

    asyncio.run(demo.ensure_seeded(force=True))
    headers, studio_id = visitor(client)
    members = {m["name"]: m for m in client.get(f"/v1/studios/{studio_id}/members", headers=headers).json()}
    assert members["Iván Romero"]["status"] == "active" and members["Iván Romero"]["games"] == ["Cripta Cronos"]
    assert members["Paula Sanz"]["status"] == "expired"
    assert members["Visitante"]["you"] is True

    invitations = client.get(f"/v1/studios/{studio_id}/invitations", headers=headers).json()
    assert {i["status"] for i in invitations} == {"pending", "accepted", "revoked", "expired"}

    # El visitante (compartido por todos) no puede romper la demo para los demás
    visitor_id = str(sql(OWNER_URL, "SELECT id FROM users WHERE email = 'visitante@demo.gms'")[0]["id"])
    assert client.delete(f"/v1/studios/{studio_id}/members/{visitor_id}", headers=headers).status_code == 403
    assert (
        client.patch(
            f"/v1/studios/{studio_id}/members/{visitor_id}", json={"role": "viewer"}, headers=headers
        ).status_code
        == 403
    )
    # Puede crear un enlace para ver cómo es, pero no sirve para entrar en la demo
    token = invite(client, headers, studio_id, role="viewer")["token"]
    outsider = user("curioso-demo")
    client.get("/v1/me", headers=outsider)
    accept = client.post("/v1/invitations/accept", json={"token": token}, headers=outsider)
    assert accept.status_code == 403 and "demo" in accept.json()["detail"]
    # Y el visitante no acepta invitaciones de estudios reales
    real = create_studio(client, user("real-demo"), "Estudio Real Demo")
    real_token = invite(client, user("real-demo"), real["id"])["token"]
    assert client.post("/v1/invitations/accept", json={"token": real_token}, headers=headers).status_code == 403

    verify = client.get(f"/v1/studios/{studio_id}/audit/verify", headers=headers).json()
    assert verify["ok"] is True


def test_a_game_cannot_take_the_team_page_address(client, studio):
    game = create_game(client, studio["owner"], studio["id"], name="Equipo").json()
    assert game["slug"] == "equipo-juego"


def test_each_studio_says_what_you_can_do_so_the_web_does_not_offer_a_wall(client, studio):
    """Un freelance no ve «Equipo»: la lista de estudios trae sus permisos, sacados de la misma matriz."""
    mine = next(s for s in client.get("/v1/studios", headers=studio["owner"]).json() if s["id"] == studio["id"])
    assert {"team.view", "team.invite", "audit.verify"} <= set(mine["permissions"])

    noe = user(f"noe-{studio['tag']}")
    joined = join(client, noe, studio["id"], studio["owner"], role="developer", game_ids=[studio["a"]["id"]])
    assert "team.view" not in joined["permissions"]
    theirs = next(s for s in client.get("/v1/studios", headers=noe).json() if s["id"] == studio["id"])
    assert "builds.upload" in theirs["permissions"]
    assert not {"team.view", "audit.view", "games.manage"} & set(theirs["permissions"])
    # Y lo que dice es lo que la API cumple
    assert client.get(f"/v1/studios/{studio['id']}/members", headers=noe).status_code == 403
