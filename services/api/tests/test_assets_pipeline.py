"""Museo, pantalla 7: tipos nuevos, objetivos medibles, cadena de entrega, dependencias y prioridad, conjuntos,
«En el juego», la arena de LiveOps y las opciones de «Generar versión optimizada».

Usa el motor y el CLIP de mentira de test_assets.py.
"""

import hashlib

from app import assets as museum
from app import mailer
from app.models import ASSET_KINDS, DEFAULT_STAGES, PLATFORMS
from tests.conftest import OWNER_URL, sql
from tests.test_assets import (
    ADMIN,
    ARTIST,
    OWNER,
    VIEWER,
    FakeEngine,
    actions,
    model,
    new_studio,
    new_version,
    process_all,
    upload,
)
from tests.test_core import create_game
from tests.test_liveops import add_member

# ---------- Lógica pura ----------


def test_goal_is_measured_on_the_named_part():
    before = {"parts": [{"name": "Hoja", "size": [0.09, 0.8, 0.02]}], "bbox": {"size": [0.34, 1.1, 0.06]}}
    after = {"parts": [{"name": "Hoja", "size": [0.09, 0.968, 0.02]}], "bbox": {"size": [0.34, 1.27, 0.06]}}
    goal = {"part": "Hoja", "metric": "length", "change": 0.2}
    result = museum.check_goal(goal, before, after)
    assert result["met"] is True and result["measured"] == 0.21
    # +19,6 % cumple un +20 % (medio punto de tolerancia); +15 %, no
    assert museum.check_goal(goal, before, {"parts": [{"name": "hoja", "size": [0, 0.957, 0]}]})["met"] is True
    assert museum.check_goal(goal, before, {"parts": [{"name": "Hoja", "size": [0, 0.92, 0]}]})["met"] is False
    # Reducir: «−10 % de ancho»
    shrink = {"part": "Hoja", "metric": "width", "change": -0.1}
    assert museum.check_goal(shrink, before, {"parts": [{"name": "Hoja", "size": [0.08, 0.8, 0.02]}]})["met"] is True
    # Sin la parte, o sin versión nueva: pendiente
    assert museum.check_goal({"part": "Guarda", "metric": "length", "change": 0.2}, before, after)["met"] is None
    assert museum.check_goal(goal, before, None)["met"] is None
    # Sin parte: el modelo entero
    assert museum.check_goal({"metric": "height", "change": 0.1}, before, after)["met"] is True


def test_goals_compare_against_the_next_processed_version():
    reviews = [{"id": 1, "version_number": 2, "goal": {"part": "Hoja", "metric": "length", "change": 0.2}}]
    versions = {
        1: {"parts": [{"name": "Hoja", "size": [0, 0.7, 0]}]},
        2: {"parts": [{"name": "Hoja", "size": [0, 0.8, 0]}]},
        3: {"parts": [{"name": "Hoja", "size": [0, 0.968, 0]}]},
    }
    (goal,) = museum.goals_for(reviews, versions)
    assert (goal["from_version"], goal["to_version"], goal["met"]) == (2, 3, True)
    (pending,) = museum.goals_for(reviews, {2: versions[2]})
    assert pending["to_version"] is None and pending["met"] is None


def test_unblocks_counts_distinct_people_downstream():
    a, b, c, d = "espada", "animacion", "icono", "capitan"
    graph = museum.blocked_by_graph([(a, b), (a, c), (b, d), (d, a)])  # con un ciclo: no se cuelga
    assets = {
        a: {"stage": 1, "stage_owners": {"1": "marcos"}, "review_status": "review"},
        b: {"stage": 3, "stage_owners": {"3": "sara"}, "review_status": "review"},
        c: {"stage": 0, "stage_owners": {}, "owner_id": "noelia", "review_status": "wip"},
        d: {"stage": 4, "stage_owners": {"4": "marcos"}, "review_status": "review"},  # el mismo responsable: no cuenta
    }
    assert museum.downstream(a, graph) == {b, c, d}
    assert museum.unblocks(a, graph, assets) == 2
    assets[d]["stage_owners"] = {"4": "jorge"}
    assert museum.unblocks(a, graph, assets) == 3
    assets[c]["review_status"] = "approved"  # lo terminado ya no espera a nadie
    assert museum.unblocks(a, graph, assets) == 2


def test_set_totals_use_each_platform_variant():
    budgets = {kind: {p: museum.default_budget(kind, p) for p in PLATFORMS} for kind in ASSET_KINDS}
    members = [
        {"kind": "character", "stats": {"triangles": 30_000}, "variants": {"switch": {"triangles": 15_000}}},
        {"kind": "weapon", "stats": {"triangles": 12_480}, "variants": {"switch": {"triangles": 2_250}}},
    ]
    totals = museum.set_totals(members, {"switch": 45_000}, budgets)
    assert totals["switch"] == {"triangles": 17_250, "limit": 45_000, "status": "green"}
    assert totals["steam"]["triangles"] == 42_480
    assert totals["steam"]["limit"] == budgets["character"]["steam"]["max_triangles"] + 15_000


def test_each_kind_is_judged_only_on_its_metrics():
    budget = museum.default_budget("audio", "web")
    assert museum.evaluate({"file_bytes": 1000, "triangles": 0}, budget, "audio")["status"] == "green"
    too_big = museum.evaluate({"file_bytes": 3 * 1024 * 1024}, budget, "audio")
    assert too_big["status"] == "red" and len(too_big["reasons"]) == 1
    switch = museum.default_budget("texture", "switch")
    four_k = {"texture_memory": 89 * 1024 * 1024, "max_texture_size": 4096, "file_bytes": 400_000}
    verdict = museum.evaluate(four_k, switch, "texture")
    assert verdict["status"] == "red"
    assert {r["metric"] for r in verdict["reasons"]} == {"texture_memory", "max_texture_size"}
    assert museum.initial_stage("weapon", list(DEFAULT_STAGES)) == 1
    assert museum.initial_stage("texture", list(DEFAULT_STAGES)) == 2
    assert museum.initial_stage("audio", ["Idea", "Hecho"]) == 0


# ---------- Por la API ----------


def _team(client, name):
    studio = new_studio(client, name)
    for email, role in (("artista@museo.dev", "artist"), ("admin@museo.dev", "admin"), ("mirona@museo.dev", "viewer")):
        add_member(studio["id"], email, role)
    return studio


def _user_id(email):
    return str(sql(OWNER_URL, "SELECT id FROM users WHERE email = $1", email)[0]["id"])


def test_formats_follow_the_kind(client):
    studio = _team(client, "Museo Tipos")
    base = f"/v1/studios/{studio['id']}/assets"

    def register(kind, filename):
        content = model(filename)
        body = {"name": filename, "kind": kind, "filename": filename, "size_bytes": len(content)}
        return client.post(base, json=body | {"sha256": hashlib.sha256(content).hexdigest()}, headers=OWNER)

    assert register("texture", "runas.jpg").status_code == 201
    assert register("ui", "icono.svg").status_code == 201
    assert register("audio", "golpe.wav").status_code == 201
    assert register("animation", "ataque.fbx").status_code == 201
    wrong = register("audio", "golpe.glb")
    assert wrong.status_code == 422 and ".wav, .ogg o .mp3" in wrong.json()["detail"]
    assert register("character", "heroe.png").status_code == 422
    listed = client.get(f"{base}?group=audio", headers=OWNER).json()
    assert [a["kind"] for a in listed["items"]] == ["audio"]
    # «Animaciones» es su propia pestaña: en «Modelos» solo van personajes, objetos, escenarios, vehículos y armas
    assert client.get(f"{base}?group=models", headers=OWNER).json()["items"] == []
    assert [a["kind"] for a in client.get(f"{base}?group=animation", headers=OWNER).json()["items"]] == ["animation"]


def test_measurable_goal_and_origin(client):
    studio = _team(client, "Museo Medidas")
    blade = [{"name": "Hoja", "size": [0.09, 0.8, 0.02], "center": [0, 0.7, 0], "triangles": 2000}]
    asset = upload(client, studio["id"], "Espada rúnica", model("espada", parts=blade), kind="weapon", origin="blender")
    process_all()
    url = f"/v1/studios/{studio['id']}/assets/{asset['id']}"
    goal = {"part": "Hoja", "metric": "length", "change": 0.2}
    asked = client.post(
        f"{url}/reviews",
        json={"to_status": "changes_requested", "body": "La hoja tiene que ser un 20 % más larga", "goal": goal},
        headers=ADMIN,
    )
    assert asked.status_code == 201 and asked.json()["goal"] == goal
    assert (
        client.post(f"{url}/reviews", json={"body": "x", "goal": goal | {"change": 0}}, headers=ADMIN).status_code
        == 422
    )

    detail = client.get(url, headers=VIEWER).json()
    assert detail["versions"][0]["origin"] == "blender"
    assert detail["goals"][0] | {"met": None, "to_version": None} == detail["goals"][0]

    longer = [blade[0] | {"size": [0.09, 0.968, 0.02]}]
    new_version(client, studio["id"], asset["id"], model("espada larga", parts=longer))
    process_all()
    (measured,) = client.get(url, headers=VIEWER).json()["goals"]
    assert measured["met"] is True and measured["measured"] == 0.21 and measured["to_version"] == 2


def test_approval_moves_the_chain_and_tells_the_next_person(client, monkeypatch):
    studio = _team(client, "Museo Cadena")
    sent = []

    async def fake_send(msg):
        sent.append(msg)

    monkeypatch.setattr(mailer.settings, "smtp_host", "mail")
    monkeypatch.setattr(mailer, "send", fake_send)
    asset = upload(client, studio["id"], "Espada", model("espada"), kind="weapon", headers=ARTIST)
    process_all()
    url = f"/v1/studios/{studio['id']}/assets/{asset['id']}"
    chain = client.get(url, headers=VIEWER).json()["pipeline"]
    assert [s["name"] for s in chain["stages"]] == ["Concepto", "Modelado", "Texturas", "Animación", "Motor"]
    assert chain["current"] == 1 and [s["state"] for s in chain["stages"]][:3] == ["done", "current", "next"]

    artist = _user_id("artista@museo.dev")
    # Solo quien aprueba reparte las fases, y solo entre gente del equipo
    owners = {"owners": {"1": _user_id("admin@museo.dev"), "2": artist}}
    assert client.patch(f"{url}/stage", json=owners, headers=ARTIST).status_code == 403
    outsider = {"owners": {"2": "00000000-0000-0000-0000-000000000000"}}
    assert client.patch(f"{url}/stage", json=outsider, headers=ADMIN).status_code == 422
    assert client.patch(f"{url}/stage", json=owners, headers=ADMIN).status_code == 200
    assert client.get(url, headers=VIEWER).json()["pipeline"]["responsible"]["id"] == owners["owners"]["1"]

    assert client.post(f"{url}/reviews", json={"to_status": "review"}, headers=ARTIST).status_code == 201
    assert client.post(f"{url}/reviews", json={"to_status": "approved"}, headers=ADMIN).status_code == 201
    detail = client.get(url, headers=VIEWER).json()
    assert detail["stage"] == 2 and detail["pipeline"]["responsible"]["id"] == artist
    entries = client.get(f"/v1/studios/{studio['id']}/audit", headers=OWNER).json()
    entries = entries["items"] if isinstance(entries, dict) else entries
    advanced = next(e for e in entries if e["action"] == "asset.stage_advanced")
    assert advanced["data"] | {"done": "Modelado", "stage": "Texturas", "owner_id": artist} == advanced["data"]
    assert len(sent) == 1 and sent[0]["To"] == "artista@museo.dev" and "Texturas" in sent[0]["Subject"]

    # Fases propias del estudio: el asset no se queda en una que ya no existe
    pipeline = f"/v1/studios/{studio['id']}/asset-pipeline"
    assert client.put(pipeline, json={"stages": ["Idea", "Hecho"]}, headers=ARTIST).status_code == 403
    assert client.put(pipeline, json={"stages": ["Idea"]}, headers=OWNER).status_code == 422
    assert client.put(pipeline, json={"stages": ["Idea", "Hecho"]}, headers=OWNER).json()["stages"] == ["Idea", "Hecho"]
    assert client.get(url, headers=VIEWER).json()["pipeline"]["current"] == 1
    # «En el juego» no se elige en una revisión
    assert client.post(f"{url}/reviews", json={"to_status": "in_game"}, headers=ADMIN).status_code == 422


def test_dependencies_priority_and_cycles(client):
    studio = _team(client, "Museo Bloqueos")
    sword = upload(client, studio["id"], "Espada", model("espada"), kind="weapon")
    attack = upload(client, studio["id"], "Animación de ataque", model("ataque"), kind="animation")
    icon = upload(client, studio["id"], "Icono", model("icono"), kind="ui", filename="icono.png")
    process_all()
    base = f"/v1/studios/{studio['id']}/assets"
    admin, artist = _user_id("admin@museo.dev"), _user_id("artista@museo.dev")
    client.patch(f"{base}/{attack['id']}/stage", json={"owners": {"3": admin}}, headers=OWNER)
    client.patch(f"{base}/{icon['id']}/stage", json={"owners": {"0": artist}}, headers=OWNER)

    added = client.post(f"{base}/{sword['slug']}/dependencies", json={"blocks": attack["slug"]}, headers=ARTIST)
    assert added.status_code == 201 and added.json()["blocks"][0]["name"] == "Animación de ataque"
    assert (
        client.post(f"{base}/{sword['id']}/dependencies", json={"blocks": icon["id"]}, headers=ARTIST).status_code
        == 201
    )
    cycle = client.post(f"{base}/{icon['id']}/dependencies", json={"blocks": sword["id"]}, headers=ARTIST)
    assert cycle.status_code == 409 and "círculo" in cycle.json()["detail"]
    assert (
        client.post(f"{base}/{sword['id']}/dependencies", json={"blocks": sword["id"]}, headers=ARTIST).status_code
        == 422
    )
    assert (
        client.post(f"{base}/{sword['id']}/dependencies", json={"blocks": icon["id"]}, headers=VIEWER).status_code
        == 403
    )

    client.post(f"{base}/{sword['id']}/reviews", json={"to_status": "review"}, headers=ARTIST)
    ranked = client.get(f"{base}?sort=priority", headers=VIEWER).json()["items"]
    assert ranked[0]["name"] == "Espada" and ranked[0]["unblocks"] == 2
    assert ranked[0]["blocks"] == ["Animación de ataque", "Icono"]
    detail = client.get(f"{base}/{attack['id']}", headers=VIEWER).json()
    assert [d["name"] for d in detail["dependencies"]["blocked_by"]] == ["Espada"]

    removed = client.delete(f"{base}/{sword['id']}/dependencies/{icon['id']}", headers=ARTIST)
    assert removed.status_code == 200 and [d["name"] for d in removed.json()["blocks"]] == ["Animación de ataque"]
    assert {"asset.dependency_added", "asset.dependency_removed"} <= set(actions(client, studio["id"]))


def test_sets_add_up_each_platform(client):
    studio = _team(client, "Museo Conjuntos")
    hero = upload(client, studio["id"], "Guerrero", model("guerrero", triangles=30_000), kind="character")
    sword = upload(client, studio["id"], "Espada", model("espada", triangles=12_480), kind="weapon")
    process_all()
    body = {"name": "Guerrero + espada", "members": [hero["slug"], sword["id"]], "max_triangles": {"switch": 45_000}}
    created = client.post(f"/v1/studios/{studio['id']}/asset-sets", json=body, headers=ARTIST)
    assert created.status_code == 201, created.text
    totals = created.json()["totals"]
    # En Switch cuentan las variantes optimizadas (el 75 % de cada límite); en Steam, los originales
    assert totals["switch"]["limit"] == 45_000 and totals["switch"]["triangles"] < 45_000
    assert totals["steam"]["triangles"] == 42_480
    detail = client.get(f"/v1/studios/{studio['id']}/assets/{sword['id']}", headers=VIEWER).json()
    assert [s["name"] for s in detail["sets"]] == ["Guerrero + espada"]
    assert client.post(f"/v1/studios/{studio['id']}/asset-sets", json=body, headers=VIEWER).status_code == 403
    gone = client.delete(f"/v1/studios/{studio['id']}/asset-sets/{created.json()['id']}", headers=ARTIST)
    assert gone.status_code == 204
    assert client.get(f"/v1/studios/{studio['id']}/asset-sets", headers=VIEWER).json() == []


def test_in_game_needs_an_approved_asset_and_an_uploaded_build(client):
    studio = _team(client, "Museo En el juego")
    game = create_game(client, OWNER, studio["id"]).json()
    asset = upload(client, studio["id"], "Cofre", model("cofre"), kind="prop", game_id=game["id"])
    process_all()

    def build(status):
        rows = sql(
            OWNER_URL,
            "INSERT INTO builds (id, studio_id, game_id, number, platform, version, status, object_key, size_bytes,"
            " sha256) VALUES (gen_random_uuid(), $1, $2, (SELECT count(*) + 1 FROM builds WHERE game_id = $2),"
            " 'web', '1.0.0', $3, 'k', 1, repeat('a', 64)) RETURNING id",
            studio["id"],
            game["id"],
            status,
        )
        return str(rows[0]["id"])

    url = f"/v1/studios/{studio['id']}/assets/{asset['id']}"
    ready = build("uploaded")
    assert client.post(f"{url}/in-game", json={"build_id": ready}, headers=ADMIN).status_code == 409  # sin aprobar
    client.post(f"{url}/reviews", json={"to_status": "approved"}, headers=ADMIN)
    assert client.post(f"{url}/in-game", json={"build_id": build("failed")}, headers=ADMIN).status_code == 409
    assert client.post(f"{url}/in-game", json={"build_id": ready}, headers=ARTIST).status_code == 403
    done = client.post(f"{url}/in-game", json={"build_id": ready}, headers=ADMIN)
    assert done.status_code == 200 and done.json()["review_status"] == "in_game"
    detail = client.get(url, headers=VIEWER).json()
    assert detail["in_game_build"]["id"] == ready and detail["in_game_build"]["number"] == 1


def test_arena_of_liveops(client):
    studio = _team(client, "Museo Arena")
    asset = upload(client, studio["id"], "Espada", model("espada"), kind="weapon")
    process_all()
    url = f"/v1/studios/{studio['id']}/assets/{asset['id']}/arena"
    assert client.post(url, headers=VIEWER).status_code == 403
    sent = client.post(url, headers=ADMIN)
    assert sent.status_code == 200 and sent.json()["arena_at"]
    assert client.delete(url, headers=ADMIN).json()["arena_at"] is None
    assert client.delete(url, headers=ADMIN).status_code == 409
    assert "asset.sent_to_arena" in actions(client, studio["id"])


def test_generate_optimized_version_with_options(client):
    studio = _team(client, "Museo Opciones")
    asset = upload(client, studio["id"], "Espada", model("espada", triangles=12_480), kind="weapon")
    process_all()
    options = {"textures": True, "lods": False, "compress": True, "platforms": ["switch"]}
    url = f"/v1/studios/{studio['id']}/assets/{asset['id']}/versions/1/reprocess"
    assert client.post(url, json=options | {"platforms": ["xbox"]}, headers=ARTIST).status_code == 422
    assert client.post(url, json=options, headers=ARTIST).status_code in (200, 202)
    engine = FakeEngine()
    process_all(engine)
    assert engine.requests[-1]["options"] == options
    # Sin opciones: como siempre (el motor decide)
    assert client.post(url, headers=ARTIST).status_code in (200, 202)
    process_all(engine)
    assert "options" not in engine.requests[-1]
