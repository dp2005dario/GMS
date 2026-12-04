"""Mi perfil: fotos (subidas o importadas del proveedor) y «Borrar mi cuenta»."""

import io

import pytest
from PIL import Image

from app import avatars
from tests.conftest import FAKE_STORAGE, OWNER_URL, as_user, sql
from tests.test_core import create_studio
from tests.test_demo import visitor
from tests.test_team import join


def png(width=600, height=400, color=(200, 80, 160), exif_rotation: int | None = None) -> bytes:
    image = Image.new("RGB", (width, height), color)
    out = io.BytesIO()
    if exif_rotation:
        exif = Image.Exif()
        exif[0x0112] = exif_rotation  # Orientation
        image.save(out, "JPEG", exif=exif)
    else:
        image.save(out, "PNG")
    return out.getvalue()


def key_of(url: str) -> str:
    return url.rsplit("/", 1)[1].removesuffix(".webp")


# ---------- Procesado ----------


def test_any_photo_becomes_a_256_px_webp_square_without_metadata():
    webp = avatars.process(png(exif_rotation=6))
    with Image.open(io.BytesIO(webp)) as image:
        assert image.format == "WEBP" and image.size == (256, 256)
        assert not image.getexif()


@pytest.mark.parametrize(
    ("content", "message"),
    [
        (b"hola, no soy una imagen", "No es una imagen válida"),
        (b"\0" * (avatars.MAX_BYTES + 1), "La imagen pesa más de 5 MB"),
    ],
)
def test_what_is_not_a_photo_is_rejected(content, message):
    with pytest.raises(avatars.AvatarError, match=message):
        avatars.process(content)


def test_pictures_are_only_imported_from_known_hosts_over_https():
    assert avatars.allowed_picture("https://lh3.googleusercontent.com/a/ACg8oc")
    assert avatars.allowed_picture("https://avatars.githubusercontent.com/u/1?v=4")
    assert not avatars.allowed_picture("http://lh3.googleusercontent.com/a/x")
    assert not avatars.allowed_picture("https://googleusercontent.com.evil.test/a")
    assert not avatars.allowed_picture("https://169.254.169.254/latest/meta-data")


# ---------- Subir, cambiar y quitar ----------


def test_upload_change_and_remove_a_photo(client):
    me = as_user("foto@perfil.test")
    assert client.get("/v1/me", headers=me).json()["avatar_url"] is None

    first = client.put("/v1/me/avatar", content=png(), headers=me)
    assert first.status_code == 200, first.text
    url = first.json()["avatar_url"]
    assert url.startswith("/api/v1/avatars/") and first.json()["avatar_source"] == "upload"

    # Se sirve sin sesión (las <img> no llevan token), en caché para siempre
    served = client.get(url.removeprefix("/api"))
    assert served.status_code == 200 and served.headers["content-type"] == "image/webp"
    assert "immutable" in served.headers["cache-control"]

    # Otra foto: otra clave, y la anterior desaparece
    second = client.put("/v1/me/avatar", content=png(color=(20, 200, 90)), headers=me).json()["avatar_url"]
    assert second != url and client.get(url.removeprefix("/api")).status_code == 404

    removed = client.delete("/v1/me/avatar", headers=me).json()
    assert removed["avatar_url"] is None and removed["avatar_source"] == "none"
    assert avatars.object_key(key_of(second)) not in FAKE_STORAGE.blobs


def test_a_broken_upload_says_why(client):
    me = as_user("rota@perfil.test")
    response = client.put("/v1/me/avatar", content=b"GIF89a roto", headers=me)
    assert response.status_code == 422 and response.json()["detail"] == "No es una imagen válida"
    assert client.get("/v1/avatars/..%2Fstudios.webp").status_code == 404


def test_the_photo_appears_in_the_team_and_the_chronicle(client):
    owner = as_user("duena-foto@perfil.test")
    studio = create_studio(client, owner, "Estudio con caras")
    url = client.put("/v1/me/avatar", content=png(), headers=owner).json()["avatar_url"]
    members = client.get(f"/v1/studios/{studio['id']}/members", headers=owner).json()
    assert members[0]["avatar_url"] == url
    chronicle = client.get(f"/v1/studios/{studio['id']}/audit", headers=owner).json()
    assert chronicle[-1]["actor_avatar"] == url


# ---------- Foto del proveedor (claim picture) ----------


def test_the_provider_photo_is_copied_once_and_never_over_an_upload(client, monkeypatch):
    calls = []

    async def fake_fetch(picture):
        calls.append(picture)
        return png()

    monkeypatch.setattr(avatars, "fetch", fake_fetch)
    google = "https://lh3.googleusercontent.com/a/foto-1"
    me = lambda picture: as_user("google@perfil.test", picture=picture)  # noqa: E731

    first = client.get("/v1/me", headers=me(google)).json()
    assert first["avatar_source"] == "provider" and first["avatar_url"]
    client.get("/v1/me", headers=me(google))
    assert calls == [google]  # la segunda petición no vuelve a descargarla

    client.get("/v1/me", headers=as_user("otro-host@perfil.test", picture="https://169.254.169.254/latest"))
    assert len(calls) == 1  # host no permitido: ni se intenta

    client.put("/v1/me/avatar", content=png(color=(1, 2, 3)), headers=me(google))
    after = client.get("/v1/me", headers=me("https://lh3.googleusercontent.com/a/foto-2")).json()
    assert after["avatar_source"] == "upload" and len(calls) == 1


def test_a_failing_provider_photo_never_breaks_the_login(client, monkeypatch):
    async def broken(picture):
        raise OSError("sin red")

    monkeypatch.setattr(avatars, "fetch", broken)
    response = client.get(
        "/v1/me", headers=as_user("sinred@perfil.test", picture="https://lh3.googleusercontent.com/x")
    )
    assert response.status_code == 200 and response.json()["avatar_url"] is None


# ---------- Borrar mi cuenta ----------


def test_deleting_the_account_deletes_solo_studios_and_leaves_shared_ones(client):
    owner = as_user("duena-borrar@perfil.test")
    shared = create_studio(client, owner, "Estudio compartido")
    me = as_user("me-voy@perfil.test")
    join(client, me, shared["id"], owner, role="developer")
    solo = create_studio(client, me, "Mi estudio a solas")
    client.put("/v1/me/avatar", content=png(), headers=me)
    my_id = client.get("/v1/me", headers=me).json()["id"]

    plan = client.get("/v1/me/deletion", headers=me).json()
    assert [s["name"] for s in plan["studios_deleted"]] == ["Mi estudio a solas"]
    assert [s["name"] for s in plan["studios_left"]] == ["Estudio compartido"] and plan["blockers"] == []

    assert client.delete("/v1/me", headers=me).status_code == 204

    assert sql(OWNER_URL, "SELECT count(*) AS n FROM studios WHERE id = $1", solo["id"])[0]["n"] == 0
    row = sql(OWNER_URL, "SELECT * FROM users WHERE id = $1", my_id)[0]
    assert row["display_name"] == "Cuenta borrada" and row["external_id"] is None and row["avatar_key"] is None
    assert row["deleted_at"] is not None and "me-voy" not in row["email"]
    # En el estudio compartido queda apuntado y la crónica sigue íntegra
    members = client.get(f"/v1/studios/{shared['id']}/members", headers=owner).json()
    assert [m["email"] for m in members] == ["duena-borrar@perfil.test"]
    entry = client.get(f"/v1/studios/{shared['id']}/audit", headers=owner).json()[0]
    assert entry["action"] == "member.left" and entry["data"]["account_deleted"] is True
    assert entry["actor_name"] == "Cuenta borrada"
    assert client.get(f"/v1/studios/{shared['id']}/audit/verify", headers=owner).json()["ok"] is True
    # Con la misma sesión ya no hay cuenta: entrar otra vez crea una nueva, vacía
    again = client.get("/v1/me", headers=me).json()
    assert again["id"] != my_id and client.get("/v1/studios", headers=me).json() == []


def test_the_last_owner_of_a_shared_studio_cannot_delete_the_account(client):
    owner = as_user("ultima-duena@perfil.test")
    studio = create_studio(client, owner, "Estudio con gente")
    join(client, as_user("companero@perfil.test"), studio["id"], owner, role="developer")

    plan = client.get("/v1/me/deletion", headers=owner).json()
    assert [s["name"] for s in plan["blockers"]] == ["Estudio con gente"]
    response = client.delete("/v1/me", headers=owner)
    assert response.status_code == 409 and "último propietario" in response.json()["detail"]
    assert client.get("/v1/me", headers=owner).json()["display_name"] != "Cuenta borrada"


def test_the_demo_visitor_cannot_upload_photos_or_delete_the_shared_account(client):
    headers = visitor(client)
    assert client.put("/v1/me/avatar", content=png(), headers=headers).status_code == 403
    assert client.delete("/v1/me/avatar", headers=headers).status_code == 403
    assert client.delete("/v1/me", headers=headers).status_code == 403
    assert client.get("/v1/me", headers=headers).json()["demo"] is True
