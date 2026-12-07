"""Museo de assets: subida, procesado (con un motor y un CLIP de mentira), semáforos, revisión, búsqueda y permisos.

El motor real (Node) tiene sus propios tests en services/worker-assets. Aquí el «archivo» que se sube es un JSON
que dice qué ficha técnica debe devolver el motor falso y qué «se ve» en su miniatura.
"""

import asyncio
import hashlib
import json
import math
import os

import httpx
import pytest

from app import assets as museum
from app.workers import assets as worker
from tests.conftest import APP_URL, FAKE_STORAGE, OWNER_URL, as_user, sql
from tests.test_liveops import add_member

OWNER = as_user("jefa@museo.dev")
ARTIST = as_user("artista@museo.dev")
ADMIN = as_user("admin@museo.dev")
VIEWER = as_user("mirona@museo.dev")
OUTSIDER = as_user("ajena@otro.dev")
MB = 1024 * 1024


# ---------- Motor y CLIP de mentira ----------


def model(look: str, triangles: int = 1000, **stats) -> bytes:
    """Un «modelo» de prueba: el motor falso lee de aquí su ficha técnica y lo que se ve en la miniatura."""
    return json.dumps({"look": look, "triangles": triangles, **stats}).encode()


def fake_stats(spec: dict, size: int) -> dict:
    return {
        "triangles": spec["triangles"],
        "vertices": spec.get("vertices", spec["triangles"]),
        "materials": spec.get("materials", 1),
        "texture_memory": spec.get("texture_memory", 4 * MB),
        "max_texture_size": spec.get("max_texture_size", 1024),
        "bones": spec.get("bones", 0),
        "file_bytes": size,
        "animations": [{"name": n, "duration": 1.0, "channels": 3} for n in spec.get("animations", [])],
        "bbox": {"min": [0, 0, 0], "max": [1, 1.8, 1], "size": [1, spec.get("height", 1.8), 1]},
        "parts": spec.get("parts", []),
    }


class FakeEngine:
    def __init__(self, error: Exception | None = None) -> None:
        self.error = error
        self.calls = 0
        self.requests: list[dict] = []

    async def process(self, request: dict) -> dict:
        self.calls += 1
        self.requests.append(request)
        if self.error:
            raise self.error
        content = FAKE_STORAGE.get_object(request["original_key"])
        spec = json.loads(content)
        prefix = request["output_prefix"]
        FAKE_STORAGE.put_object(f"{prefix}/thumbnail.webp", f"thumb:{spec['look']}".encode(), "image/webp")
        stats = fake_stats(spec, len(content))
        variants = []
        for platform, budget in request["budgets"].items():
            if not any(stats[m] > budget[limit] for m, limit, _, _ in museum.METRICS):
                continue
            optimized = stats | {
                "triangles": min(stats["triangles"], int(budget["max_triangles"] * 0.75)),
                "vertices": min(stats["vertices"], int(budget["max_vertices"] * 0.75)),
                "texture_memory": min(stats["texture_memory"], int(budget["max_texture_memory"] * 0.5)),
                "max_texture_size": min(stats["max_texture_size"], budget["max_texture_size"]),
                "file_bytes": 1000,
            }
            key = f"{prefix}/variants/{platform}/lod0.glb"
            FAKE_STORAGE.put_object(key, b"glb optimizado " + platform.encode())
            variants.append(
                {
                    "platform": platform,
                    "glb_key": key,
                    "glb_bytes": 1000,
                    "thumbnail_key": f"{prefix}/variants/{platform}/thumbnail.webp",
                    "stats": optimized,
                    "lods": [
                        {"level": 0, "key": key, "bytes": 1000, "triangles": optimized["triangles"], "vertices": 1}
                    ],
                    "steps": [{"step": "simplify", "detail": "Malla simplificada"}],
                    "warnings": [],
                }
            )
        return {
            "sha256": hashlib.sha256(content).hexdigest(),
            "glb_key": request["original_key"],
            "glb_bytes": len(content),
            "normalized_is_original": True,
            "thumbnail_key": f"{prefix}/thumbnail.webp",
            "stats": stats,
            "validation": {"errors": 0, "warnings": 0, "infos": 0, "messages": []},
            "checks": [{"code": "pivot", "ok": True, "message": "Pivote en la base y centrado"}],
            "variants": variants,
        }


def bag_of_words(value: str) -> list[float]:
    """«Embedding» de mentira: cada palabra suma en una dimensión fija. Frases con palabras en común se parecen."""
    vector = [0.0] * 512
    for word in value.lower().replace(".", " ").replace(",", " ").split():
        vector[int(hashlib.md5(word.encode()).hexdigest(), 16) % 512] += 1
    norm = math.sqrt(sum(v * v for v in vector)) or 1
    return [v / norm for v in vector]


class FakeClip:
    def image(self, data: bytes) -> list[float]:
        return bag_of_words(data.decode().removeprefix("thumb:"))

    def text(self, value: str) -> list[float]:
        return bag_of_words(value)


def process_all(engine=None, embedder=None) -> int:
    engine = engine or FakeEngine()
    embedder = embedder if embedder is not None else FakeClip()

    async def go():
        done = 0
        while await worker.process_one(engine, FAKE_STORAGE, embedder):
            done += 1
        return done

    return asyncio.run(go())


# ---------- Utilidades ----------


def new_studio(client, name, headers=OWNER):
    return client.post("/v1/studios", json={"name": name}, headers=headers).json()


def upload(client, studio_id, name, content, kind="character", headers=OWNER, filename="modelo.glb", **extra):
    body = {
        "name": name,
        "kind": kind,
        "filename": filename,
        "size_bytes": len(content),
        "sha256": hashlib.sha256(content).hexdigest(),
    } | extra
    response = client.post(f"/v1/studios/{studio_id}/assets", json=body, headers=headers)
    assert response.status_code == 201, response.text
    ticket = response.json()
    key = ticket["upload_url"].split("/gms/", 1)[1].split("?", 1)[0]
    FAKE_STORAGE.put_object(key, content)
    done = client.post(f"/v1/studios/{studio_id}/assets/{ticket['asset']['id']}/versions/1/complete", headers=headers)
    assert done.status_code == 200, done.text
    return ticket["asset"]


def new_version(client, studio_id, asset_id, content, headers=OWNER):
    body = {"filename": "v2.glb", "size_bytes": len(content), "sha256": hashlib.sha256(content).hexdigest()}
    ticket = client.post(f"/v1/studios/{studio_id}/assets/{asset_id}/versions", json=body, headers=headers).json()
    key = ticket["upload_url"].split("/gms/", 1)[1].split("?", 1)[0]
    FAKE_STORAGE.put_object(key, content)
    number = ticket["version"]["number"]
    response = client.post(f"/v1/studios/{studio_id}/assets/{asset_id}/versions/{number}/complete", headers=headers)
    assert response.status_code == 200, response.text
    return number


def actions(client, studio_id):
    entries = client.get(f"/v1/studios/{studio_id}/audit", headers=OWNER).json()
    return [e["action"] for e in (entries["items"] if isinstance(entries, dict) else entries)]


@pytest.fixture(autouse=True)
def drain_queue(client):
    """Cada test empieza sin versiones pendientes de otros tests."""
    process_all()
    yield


# ---------- Semáforos (lógica pura) ----------


def test_traffic_light_per_metric_and_platform():
    budget = museum.default_budget("character", "switch")
    assert museum.evaluate({"triangles": 10_000}, budget)["status"] == "green"
    amber = museum.evaluate({"triangles": 16_000}, budget)  # 80 % de 20 000
    assert amber["status"] == "amber" and amber["reasons"][0]["metric"] == "triangles"
    red = museum.evaluate({"triangles": 89_066, "max_texture_size": 2048}, budget)
    assert red["status"] == "red"
    assert [r["metric"] for r in red["reasons"]] == ["triangles", "max_texture_size"]
    assert red["reasons"][0]["message"] == "Triángulos: 89.066 de 20.000"

    budgets = {p: museum.default_budget("character", p) for p in ("steam", "playstation", "switch", "web")}
    status = museum.platform_status({"triangles": 89_066}, budgets, {"switch": {"triangles": 15_000}})
    assert status["steam"]["status"] == "amber"  # 89 % del límite de Steam
    assert museum.evaluate({"max_texture_size": 1024}, budget)["status"] == "green"  # justo en el tope: bien
    assert status["switch"] == status["switch"] | {"status": "green", "original": "red", "optimized": "green"}
    assert status["switch"]["original_reasons"][0]["metric"] == "triangles"
    assert status["web"]["status"] == "red"  # rojo y sin variante: sigue en rojo


def test_diff_between_versions_in_plain_words():
    before = {
        "triangles": 1000,
        "vertices": 900,
        "max_texture_size": 4096,
        "materials": 2,
        "bones": 0,
        "animations": [],
    }
    after = before | {"triangles": 1120, "max_texture_size": 2048, "bones": 33, "animations": [{"name": "Idle"}]}
    texts = [c["text"] for c in museum.diff_stats(before, after)]
    assert texts == ["+12 % triángulos", "texturas 4096 → 2048 px", "+33 huesos", "animaciones nuevas: Idle"]
    assert museum.diff_stats(None, after) == []


# ---------- Flujo completo ----------


def test_upload_process_and_read_the_museum(client):
    studio = new_studio(client, "Museo Uno")
    base = f"/v1/studios/{studio['id']}/assets"
    asset = upload(
        client,
        studio["id"],
        "Capitán de los Tercios",
        model("capitán con morrión y espada", triangles=89_066, texture_memory=64 * MB, max_texture_size=2048),
        tags=["Tercios", "capitán", "tercios"],
        license="CC BY 4.0",
        author="Meshy",
    )
    assert asset["slug"] == "capitan-de-los-tercios" and asset["tags"] == ["tercios", "capitán"]
    pending = client.get(f"{base}/{asset['id']}", headers=OWNER).json()
    assert pending["processing"] is True and pending["versions"][0]["status"] == "pending"

    assert process_all() == 1
    detail = client.get(f"{base}/capitan-de-los-tercios", headers=OWNER).json()
    assert detail["processing"] is False and detail["current_version"] == 1
    assert detail["license"] == "CC BY 4.0" and detail["author"] == "Meshy"
    assert detail["thumbnail_url"].startswith("http://storage.test/")
    version = detail["versions"][0]
    assert version["status"] == "ready" and version["stats"]["triangles"] == 89_066
    assert version["checks"][0]["ok"] is True
    # En rojo para Switch y web; el worker hizo variantes que sí cumplen
    switch = detail["platform_status"]["switch"]
    assert switch["original"] == "red" and switch["status"] == "green" and switch["optimized"] == "green"
    assert detail["platform_status"]["steam"]["status"] == "amber"
    platforms = {v["platform"]: v for v in version["variants"]}
    assert set(platforms) == {"switch", "web"}
    assert platforms["switch"]["stats"]["triangles"] == 15_000
    assert "key" not in platforms["switch"]["lods"][0]  # las claves del almacenamiento no salen

    glb = client.get(f"{base}/{asset['id']}/model?platform=switch", headers=OWNER)
    assert glb.status_code == 200 and glb.content == b"glb optimizado switch"
    assert glb.headers["content-type"] == "model/gltf-binary"
    assert client.get(f"{base}/{asset['id']}/model", headers=OWNER).content.startswith(b'{"look"')
    assert client.get(f"{base}/{asset['id']}/model?platform=steam", headers=OWNER).status_code == 404
    link = client.get(f"{base}/{asset['id']}/download?platform=switch", headers=OWNER).json()
    assert link["kind"] == "variant" and link["filename"] == "capitan-de-los-tercios-v1-switch.glb"
    assert client.get(f"{base}/{asset['id']}/download?platform=steam", headers=OWNER).json()["kind"] == "glb"

    listing = client.get(base, headers=OWNER).json()
    assert listing["total"] == 1 and listing["items"][0]["name"] == "Capitán de los Tercios"
    assert ["asset.processed", "asset.uploaded", "asset.created"] == actions(client, studio["id"])[:3]


def test_same_file_is_not_stored_twice(client):
    studio = new_studio(client, "Museo Dos")
    content = model("barril")
    upload(client, studio["id"], "Barril", content, kind="prop")
    again = client.post(
        f"/v1/studios/{studio['id']}/assets",
        json={
            "name": "Otro barril",
            "kind": "prop",
            "filename": "barril.glb",
            "size_bytes": len(content),
            "sha256": hashlib.sha256(content).hexdigest().upper(),
        },
        headers=OWNER,
    )
    assert again.status_code == 409 and "«Barril» v1" in again.json()["detail"]
    bad = client.post(
        f"/v1/studios/{studio['id']}/assets",
        json={"name": "Raro", "kind": "prop", "filename": "raro.obj", "size_bytes": 5, "sha256": "a" * 64},
        headers=OWNER,
    )
    assert bad.status_code == 422 and ".glb" in bad.json()["detail"]


def test_new_version_shows_what_changed_and_goes_back_to_review(client):
    studio = new_studio(client, "Museo Tres")
    asset = upload(client, studio["id"], "Caballero", model("caballero", triangles=7000))
    process_all()
    base = f"/v1/studios/{studio['id']}/assets/{asset['id']}"
    assert client.post(f"{base}/reviews", json={"to_status": "approved"}, headers=OWNER).status_code == 201
    assert new_version(client, studio["id"], asset["id"], model("caballero", triangles=7840, animations=["Idle"])) == 2
    assert client.get(base, headers=OWNER).json()["review_status"] == "review"  # una versión nueva se revisa
    process_all()
    detail = client.get(base, headers=OWNER).json()
    assert detail["current_version"] == 2
    changes = [c["text"] for c in detail["versions"][0]["diff"]]
    assert "+12 % triángulos" in changes and "animaciones nuevas: Idle" in changes


def test_review_roles_and_anchored_comments(client):
    studio = new_studio(client, "Museo Cuatro")
    for email, role in (("artista@museo.dev", "artist"), ("admin@museo.dev", "admin"), ("mirona@museo.dev", "viewer")):
        add_member(studio["id"], email, role)
    asset = upload(client, studio["id"], "Espada", model("espada"), kind="weapon", headers=ARTIST)
    process_all()
    reviews = f"/v1/studios/{studio['id']}/assets/{asset['id']}/reviews"

    assert client.post(reviews, json={"to_status": "review"}, headers=ARTIST).status_code == 201
    denied = client.post(reviews, json={"to_status": "approved"}, headers=ARTIST)
    assert denied.status_code == 403 and "owner y admin" in denied.json()["detail"]
    assert client.post(reviews, json={"to_status": "changes_requested"}, headers=ADMIN).status_code == 422
    anchor = {"camera": {"position": [2, 1.6, 3], "target": [0, 1, 0]}, "animation": "Attack", "time": 0.4}
    asked = client.post(
        reviews, json={"to_status": "changes_requested", "body": "La hoja es corta", "anchor": anchor}, headers=ADMIN
    )
    assert asked.status_code == 201
    assert asked.json() | {"from_status": "review", "to_status": "changes_requested", "anchor": anchor} == asked.json()
    assert client.post(reviews, json={"body": "Me gusta"}, headers=VIEWER).status_code == 403
    assert client.post(reviews, json={"to_status": "review"}, headers=ARTIST).status_code == 201
    assert client.post(reviews, json={"to_status": "approved"}, headers=ADMIN).status_code == 201
    assert client.post(reviews, json={"to_status": "wip"}, headers=ARTIST).status_code == 403  # aprobado: no lo reabre

    detail = client.get(f"/v1/studios/{studio['id']}/assets/{asset['id']}", headers=VIEWER).json()
    assert detail["review_status"] == "approved"
    history = [(r["author_name"], r["to_status"]) for r in detail["reviews"]]
    assert history == [
        ("Artista", "review"),
        ("Admin", "changes_requested"),
        ("Artista", "review"),
        ("Admin", "approved"),
    ]
    assert "asset.review_status_changed" in actions(client, studio["id"])
    # Un viewer mira, pero no sube
    assert client.post(f"/v1/studios/{studio['id']}/assets", json={}, headers=VIEWER).status_code in (403, 422)


def test_budgets_can_change_and_traffic_lights_follow(client):
    studio = new_studio(client, "Museo Cinco")
    add_member(studio["id"], "artista@museo.dev", "artist")
    asset = upload(
        client,
        studio["id"],
        "Cofre",
        model("cofre", triangles=3300, max_texture_size=512, texture_memory=2 * MB),
        kind="prop",
    )
    process_all()
    base = f"/v1/studios/{studio['id']}"
    assert (
        client.get(f"{base}/assets/{asset['id']}", headers=OWNER).json()["platform_status"]["switch"]["status"]
        == "amber"
    )

    budgets = client.get(f"{base}/asset-budgets", headers=ARTIST).json()
    assert budgets["budgets"]["prop"]["switch"]["max_triangles"] == 4000
    assert budgets["budgets"]["prop"]["switch"]["custom"] is False
    stricter = museum.default_budget("prop", "switch") | {"max_triangles": 2000}
    assert client.put(f"{base}/asset-budgets/prop/switch", json=stricter, headers=ARTIST).status_code == 403
    changed = client.put(f"{base}/asset-budgets/prop/switch", json=stricter, headers=OWNER).json()
    assert changed["custom"] is True and changed["recalculated"] == 1
    assert (
        client.get(f"{base}/assets/{asset['id']}", headers=OWNER).json()["platform_status"]["switch"]["status"] == "red"
    )
    assert client.get(f"{base}/assets?red=switch", headers=OWNER).json()["total"] == 1

    reset = client.delete(f"{base}/asset-budgets/prop/switch", headers=OWNER).json()
    assert reset["max_triangles"] == 4000 and reset["custom"] is False
    assert client.get(f"{base}/assets?red=switch", headers=OWNER).json()["total"] == 0
    assert "asset_budget.changed" in actions(client, studio["id"])


def test_natural_language_search_and_text_fallback(client):
    from app.main import app
    from app.routers import assets as router

    studio = new_studio(client, "Museo Seis")
    upload(client, studio["id"], "Espada del rey", model("espada dorada con gemas"), kind="weapon")
    upload(client, studio["id"], "Barril", model("barril de madera"), kind="prop")
    upload(client, studio["id"], "Escudo", model("escudo redondo de madera"), kind="weapon")
    process_all()
    url = f"/v1/studios/{studio['id']}/assets/search"

    async def fake_embed(query):
        return bag_of_words(query)

    app.dependency_overrides[router.get_text_embedder] = lambda: fake_embed
    try:
        found = client.get(url, params={"q": "espada dorada"}, headers=OWNER).json()["items"]
        assert found[0]["name"] == "Espada del rey" and found[0]["score"] > found[1]["score"]
        wood = client.get(url, params={"q": "algo de madera", "kind": "prop"}, headers=OWNER).json()["items"]
        assert [a["name"] for a in wood] == ["Barril"]
        # La miniatura no dice nada de «rey» (como pasa con CLIP y «cofre»): lo encuentra por el nombre
        king = client.get(url, params={"q": "el arma del Rey"}, headers=OWNER).json()["items"]
        assert king[0]["name"] == "Espada del rey"
    finally:
        app.dependency_overrides.pop(router.get_text_embedder)

    async def no_ai(query):
        return None

    app.dependency_overrides[router.get_text_embedder] = lambda: no_ai
    try:
        found = client.get(url, params={"q": "escudo"}, headers=OWNER).json()["items"]
        assert [a["name"] for a in found] == ["Escudo"] and found[0]["score"] is None
    finally:
        app.dependency_overrides.pop(router.get_text_embedder)


def test_new_databases_come_with_pgvector():
    """La comprobación de las copias restaura con un rol que no puede crear extensiones: template1 ya la trae."""
    from urllib.parse import urlsplit

    import asyncpg

    async def check() -> bool:
        conn = await asyncpg.connect(urlsplit(os.environ["DATABASE_URL"])._replace(path="/template1").geturl())
        try:
            return await conn.fetchval("SELECT count(*) FROM pg_extension WHERE extname = 'vector'") == 1
        finally:
            await conn.close()

    assert asyncio.run(check())


def test_query_words_ignore_accents_plurals_and_filler():
    assert museum.query_words("Un cofre del tesoro, dorado") == ["cofre", "tesoro", "dorado"]
    assert museum.query_words("«Capitán» con ESPADAS y espadas") == ["capitan", "espada"]
    assert museum.query_words("de la") == []


def test_duplicates_are_detected_by_look(client):
    studio = new_studio(client, "Museo Siete")
    original = upload(client, studio["id"], "Esqueleto guerrero", model("esqueleto con hacha"))
    process_all()
    # Otro archivo (otro sha256) que se ve igual
    copy = upload(client, studio["id"], "Esqueleto (copia)", model("esqueleto con hacha", triangles=1001))
    process_all()
    detail = client.get(f"/v1/studios/{studio['id']}/assets/{copy['id']}", headers=OWNER).json()
    similar = detail["versions"][0]["similar"]
    assert similar[0]["name"] == "Esqueleto guerrero" and similar[0]["score"] >= 0.95
    assert actions(client, studio["id"])[0] == "asset.duplicate_suspected"
    like = client.get(f"/v1/studios/{studio['id']}/assets/{original['id']}/similar", headers=OWNER).json()
    assert like["items"][0]["name"] == "Esqueleto (copia)"


def test_broken_models_and_engine_outages(client):
    studio = new_studio(client, "Museo Ocho")
    base = f"/v1/studios/{studio['id']}/assets"
    broken = upload(client, studio["id"], "Roto", model("nada"))
    process_all(engine=FakeEngine(worker.EngineInputError("No es un archivo glTF, GLB ni FBX")))
    version = client.get(f"{base}/{broken['id']}", headers=OWNER).json()["versions"][0]
    assert version["status"] == "failed" and version["error"] == "No es un archivo glTF, GLB ni FBX"

    # El motor no responde: se reintenta más tarde (sin bloquear la cola) y, tras 3 intentos, falla
    down = FakeEngine(httpx.ConnectError("sin conexión"))
    flaky = upload(client, studio["id"], "Intermitente", model("algo"))
    for _ in range(4):
        process_all(engine=down)
        # (sin esperar al reintento: se adelanta el reloj soltando el alquiler)
        sql(OWNER_URL, "UPDATE asset_versions SET locked_until = NULL WHERE status = 'pending'")
    version = client.get(f"{base}/{flaky['id']}", headers=OWNER).json()["versions"][0]
    assert version["status"] == "failed" and "3 intentos" in version["error"]
    assert down.calls == 3

    # Se puede volver a procesar
    assert client.post(f"{base}/{flaky['id']}/versions/1/reprocess", headers=OWNER).status_code == 200
    process_all()
    assert client.get(f"{base}/{flaky['id']}", headers=OWNER).json()["versions"][0]["status"] == "ready"


def test_listing_filters_and_pagination(client):
    studio = new_studio(client, "Museo Nueve")
    for i in range(5):
        upload(client, studio["id"], f"Antorcha {i}", model(f"antorcha {i}"), kind="prop", tags=["mazmorra"])
    # 300 huesos: el optimizador no los puede quitar, así que sigue en rojo aunque haya variante
    upload(client, studio["id"], "Dragón", model("dragón enorme", triangles=500_000, bones=300), kind="character")
    process_all()
    base = f"/v1/studios/{studio['id']}/assets"
    first = client.get(base, params={"limit": 4}, headers=OWNER).json()
    assert first["total"] == 6 and len(first["items"]) == 4 and first["next_cursor"]
    second = client.get(base, params={"limit": 4, "cursor": first["next_cursor"]}, headers=OWNER).json()
    assert len(second["items"]) == 2 and second["next_cursor"] is None
    assert {a["id"] for a in first["items"]}.isdisjoint({a["id"] for a in second["items"]})
    assert client.get(base, params={"kind": "prop", "tag": "Mazmorra"}, headers=OWNER).json()["total"] == 5
    assert [a["name"] for a in client.get(base, params={"red": "steam"}, headers=OWNER).json()["items"]] == ["Dragón"]
    assert client.get(base, params={"q": "dragón"}, headers=OWNER).json()["total"] == 1
    assert client.get(base, params={"status": "approved"}, headers=OWNER).json()["total"] == 0


def test_other_studios_see_nothing(client):
    studio = new_studio(client, "Museo Privado")
    asset = upload(client, studio["id"], "Secreto", model("secreto"))
    process_all()
    base = f"/v1/studios/{studio['id']}/assets"
    assert client.get(base, headers=OUTSIDER).status_code == 404
    assert client.get(f"{base}/{asset['id']}", headers=OUTSIDER).status_code == 404
    assert client.get(f"{base}/{asset['id']}/model", headers=OUTSIDER).status_code == 404
    # Y dentro de PostgreSQL: otro estudio (o ninguno) no ve ni el asset ni sus versiones
    other = new_studio(client, "Museo Ajeno", headers=OUTSIDER)
    for table in ("assets", "asset_versions", "asset_variants"):
        assert sql(APP_URL, f"SELECT id FROM {table}", context={"studio_id": other["id"]}) == []
        assert sql(APP_URL, f"SELECT id FROM {table}") == []
    assert len(sql(APP_URL, "SELECT id FROM assets", context={"studio_id": studio["id"]})) == 1
