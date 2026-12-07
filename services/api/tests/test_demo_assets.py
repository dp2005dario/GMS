"""Museo de la demo: catálogo con créditos, texturas incrustadas, duplicado a propósito y reseteo limpio."""

import asyncio
import hashlib

import pytest

from app import demo, demo_assets
from app.config import settings
from tests.conftest import FAKE_STORAGE, OWNER_URL, sql


def tiny_glb(name: str, images: list[dict] | None = None) -> bytes:
    document = {"asset": {"version": "2.0", "generator": name}, "buffers": [{"byteLength": 4}]}
    if images:
        document["images"] = images
    return demo_assets._pack_glb(document, b"\x01\x02\x03\x04")


def visitor(client) -> tuple[dict, str]:
    headers = {"Authorization": f"Bearer {client.post('/v1/demo/session').json()['access_token']}"}
    studio = client.get("/v1/studios", headers=headers).json()[0]
    return headers, studio["id"]


def test_external_textures_are_embedded_in_the_glb(tmp_path):
    (tmp_path / "Textures").mkdir()
    png = b"\x89PNG\r\n\x1a\n" + b"x" * 37
    (tmp_path / "Textures" / "colormap.png").write_bytes(png)
    glb = tiny_glb("coche", [{"uri": "Textures/colormap.png", "name": "colormap"}])

    document, binary = demo_assets._split_glb(demo_assets.embed_external_images(glb, tmp_path))
    image = document["images"][0]
    view = document["bufferViews"][image["bufferView"]]
    assert "uri" not in image and image["mimeType"] == "image/png"
    assert binary[view["byteOffset"] : view["byteOffset"] + view["byteLength"]] == png
    assert document["buffers"][0]["byteLength"] == len(binary.rstrip(b"\x00")) or view["byteOffset"] % 4 == 0


def test_a_texture_outside_the_model_folder_is_refused(tmp_path):
    (tmp_path / "secreto.png").write_bytes(b"no")
    (tmp_path / "modelo").mkdir()
    glb = tiny_glb("malo", [{"uri": "../secreto.png"}])
    with pytest.raises(ValueError, match="fuera de la carpeta"):
        demo_assets.embed_external_images(glb, tmp_path / "modelo")


def test_the_retouched_copy_has_another_hash_but_the_same_geometry():
    glb = tiny_glb("barril")
    copy = demo_assets.retouch(glb, "reexportado")
    assert hashlib.sha256(copy).digest() != hashlib.sha256(glb).digest()
    assert demo_assets._split_glb(copy)[1] == demo_assets._split_glb(glb)[1]


def test_every_catalog_entry_has_credits_and_a_unique_slug():
    slugs = [a.slug for a in demo_assets.CATALOG]
    assert len(slugs) == len(set(slugs)) and len(slugs) >= 40
    for entry in demo_assets.CATALOG:
        license_, author, source = entry.credits
        assert license_.startswith("CC") and author and source.startswith("https://")
    by_slug = {a.slug: a for a in demo_assets.CATALOG}
    assert len(by_slug["capitan-de-los-tercios"].files) == 2  # v1 sin esqueleto → v2 animado
    assert by_slug["mad-a14"].credits[0] == "CC BY-NC 4.0"


@pytest.fixture
def demo_dir(tmp_path, monkeypatch):
    """Una copia del catálogo con modelos diminutos, sin el thornwarden (como si no se hubiera descargado)."""
    for entry in demo_assets.CATALOG:
        for file in entry.files:
            if "thornwarden" in file:
                continue
            path = tmp_path / file
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(tiny_glb(file))
    monkeypatch.setattr(settings, "demo_assets_dir", str(tmp_path))
    yield tmp_path
    # Sin modelos: la demo vuelve a sembrarse sin museo y no deja versiones pendientes para otros tests
    monkeypatch.setattr(settings, "demo_assets_dir", str(tmp_path / "no-existe"))
    asyncio.run(demo.ensure_seeded(force=True))


def test_demo_museum_is_seeded_with_reviews_versions_and_a_duplicate(client, demo_dir):
    asyncio.run(demo.ensure_seeded(force=True))
    headers, studio_id = visitor(client)
    base = f"/v1/studios/{studio_id}/assets"

    page = client.get(base, params={"limit": 100}, headers=headers).json()
    assert page["total"] == len(demo_assets.CATALOG) - 1  # falta el thornwarden
    assert all(a["processing"] for a in page["items"])  # en cola para el worker

    captain = client.get(f"{base}/capitan-de-los-tercios", headers=headers).json()
    assert [v["number"] for v in captain["versions"]] == [2, 1]
    assert captain["license"] == "CC BY 4.0" and captain["review_status"] == "review"
    assert [r["to_status"] for r in captain["reviews"] if r["to_status"]] == ["review", "changes_requested", "review"]
    attack = next(r for r in captain["reviews"] if r["anchor"] and r["anchor"].get("animation"))
    assert attack["anchor"]["animation"] == "Attack" and attack["author_name"] == "Noelia Ruiz"

    car = client.get(f"{base}/mad-a14", headers=headers).json()
    assert car["review_status"] == "approved" and car["license"] == "CC BY-NC 4.0"
    assert client.get(f"{base}/esqueleto-mago", headers=headers).json()["review_status"] == "changes_requested"

    # Pantalla 7: la espada rúnica, con su objetivo medible, su cadena, sus bloqueos, su conjunto y su origen
    sword = client.get(f"{base}/espada-runica", headers=headers).json()
    assert [v["number"] for v in sword["versions"]] == [3, 2, 1]
    assert {v["origin"] for v in sword["versions"]} == {"blender"} and sword["review_status"] == "review"
    (goal,) = sword["goals"]
    assert goal["part"] == "Hoja" and goal["requested"] == 0.2 and goal["author_name"] == "Lucía Ortega"
    assert sword["pipeline"]["current"] == 1 and sword["pipeline"]["responsible"]["name"] == "Marcos Vidal"
    assert [d["name"] for d in sword["dependencies"]["blocks"]] == ["Animación de ataque", "Icono de habilidad"]
    assert [s["name"] for s in sword["sets"]] == ["Guerrero + escudo + espada"]
    ranked = client.get(base, params={"sort": "priority", "group": "models"}, headers=headers).json()["items"]
    assert ranked[0]["slug"] == "espada-runica" and ranked[0]["unblocks"] == 3
    knight = client.get(f"{base}/caballero", headers=headers).json()
    assert knight["review_status"] == "in_game" and knight["in_game_build"]["platform"]
    kinds = {a["slug"]: a["kind"] for a in page["items"]}
    assert kinds["runas-de-la-hoja"] == "texture" and kinds["icono-de-habilidad"] == "ui"
    assert kinds["golpe-de-espada"] == "audio" and kinds["animacion-de-ataque"] == "animation"

    copy = client.get(f"{base}/barril-de-roble", headers=headers).json()
    original = client.get(f"{base}/barril-grande", headers=headers).json()
    assert copy["versions"][0]["sha256"] != original["versions"][0]["sha256"]

    # Nada de la historia sembrada queda en el futuro (si no, un comentario nuevo saldría antes que los viejos)
    future = sql(
        OWNER_URL,
        "SELECT (SELECT count(*) FROM assets WHERE created_at > now())"
        " + (SELECT count(*) FROM asset_versions WHERE created_at > now())"
        " + (SELECT count(*) FROM asset_reviews WHERE created_at > now()) AS n",
    )[0]["n"]
    assert future == 0

    verify = client.get(f"/v1/studios/{studio_id}/audit/verify", headers=headers).json()
    assert verify["ok"] is True
    assert (
        sql(
            OWNER_URL,
            "SELECT count(*) AS n FROM memberships m JOIN users u ON u.id = m.user_id "
            "WHERE u.email = 'sara@demo.gms' AND m.role = 'artist'",
        )[0]["n"]
        == 1
    )


def test_downloading_a_big_model_reseeds_the_demo_and_old_files_go_away(client, demo_dir):
    asyncio.run(demo.ensure_seeded(force=True))
    _, old_studio = visitor(client)
    assert any(k.startswith(f"studios/{old_studio}/assets/") for k in FAKE_STORAGE.objects)

    asyncio.run(demo.ensure_seeded())  # nada nuevo: no se toca
    assert visitor(client)[1] == old_studio

    (demo_dir / "sketchfab" / "thornwarden.glb").write_bytes(tiny_glb("thornwarden"))
    asyncio.run(demo.ensure_seeded())
    headers, new_studio = visitor(client)
    assert new_studio != old_studio
    boss = client.get(f"/v1/studios/{new_studio}/assets/thornwarden", headers=headers).json()
    assert boss["kind"] == "character" and boss["author"] == "6 · Atahan Danaci"
    assert not any(k.startswith(f"studios/{old_studio}/") for k in FAKE_STORAGE.objects)
