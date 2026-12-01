import hashlib

from tests.conftest import FAKE_STORAGE, OWNER_URL, as_user, sql

OWNER = as_user("lead@forja.dev")
OUTSIDER = as_user("nadie@fuera.dev")
CONTENT = b"build de prueba" * 1000
SIZE = len(CONTENT)
SHA = hashlib.sha256(CONTENT).hexdigest()


def setup_game(client, studio_name, platforms=("steam", "web")):
    studio = client.post("/v1/studios", json={"name": studio_name}, headers=OWNER).json()
    game = client.post(
        f"/v1/studios/{studio['id']}/games",
        json={"name": "Forja Eterna", "platforms": list(platforms)},
        headers=OWNER,
    ).json()
    return f"/v1/studios/{studio['id']}/games/{game['id']}/builds", studio


def register(client, url, **body):
    payload = {"platform": "steam", "size_bytes": len(CONTENT), "sha256": SHA, "version": "0.1.0"} | body
    return client.post(url, json=payload, headers=OWNER)


def upload(ticket, size=SIZE):
    """Simula el PUT directo al almacenamiento."""
    key = ticket["upload_url"].split("/gms/", 1)[1].split("?", 1)[0]
    FAKE_STORAGE.objects[key] = size


def test_full_upload_flow(client):
    url, studio = setup_game(client, "Forja Studio")
    response = register(client, url, commit_sha="a1b2c3d", branch="main")
    assert response.status_code == 201, response.text
    ticket = response.json()
    assert ticket["method"] == "PUT"
    assert ticket["expires_in"] == 900
    assert ticket["build"]["number"] == 1
    assert ticket["build"]["status"] == "pending_upload"

    build_id = ticket["build"]["id"]
    assert client.post(f"{url}/{build_id}/complete", headers=OWNER).status_code == 409  # aún no subida

    upload(ticket)
    done = client.post(f"{url}/{build_id}/complete", headers=OWNER)
    assert done.status_code == 200, done.text
    assert done.json()["status"] == "uploaded"
    assert client.post(f"{url}/{build_id}/complete", headers=OWNER).status_code == 409  # no dos veces

    detail = client.get(f"{url}/{build_id}", headers=OWNER).json()
    assert "X-Amz-Signature=get" in detail["download_url"]

    actions = [e["action"] for e in client.get(f"/v1/studios/{studio['id']}/audit", headers=OWNER).json()]
    assert actions[:2] == ["build.uploaded", "build.registered"]


def test_build_numbers_are_sequential_per_game(client):
    url, _ = setup_game(client, "Secuencia Games")
    numbers = [register(client, url).json()["build"]["number"] for _ in range(3)]
    assert numbers == [1, 2, 3]
    listed = client.get(url, headers=OWNER).json()
    assert [b["number"] for b in listed] == [3, 2, 1]


def test_size_mismatch_marks_build_failed(client):
    url, studio = setup_game(client, "Tamaño Erróneo")
    ticket = register(client, url).json()
    upload(ticket, size=len(CONTENT) - 1)
    response = client.post(f"{url}/{ticket['build']['id']}/complete", headers=OWNER)
    assert response.status_code == 422
    # El fallo queda registrado aunque la respuesta sea un error.
    stored = sql(OWNER_URL, "SELECT status FROM builds WHERE id = $1", ticket["build"]["id"])
    assert stored[0]["status"] == "failed"
    actions = [e["action"] for e in client.get(f"/v1/studios/{studio['id']}/audit", headers=OWNER).json()]
    assert actions[0] == "build.rejected"


def test_rejects_platform_not_configured_for_game(client):
    url, _ = setup_game(client, "Solo Web", platforms=("web",))
    assert register(client, url, platform="switch").status_code == 422


def test_validates_hash_format(client):
    url, _ = setup_game(client, "Hash Raro")
    assert register(client, url, sha256="no-es-un-hash").status_code == 422


def test_outsiders_cannot_see_or_upload_builds(client):
    url, _ = setup_game(client, "Builds Privadas")
    register(client, url)
    assert client.get(url, headers=OUTSIDER).status_code == 404
    body = {"platform": "steam", "size_bytes": 1, "sha256": SHA}
    assert client.post(url, json=body, headers=OUTSIDER).status_code == 404


def test_accepts_uppercase_hash_from_windows(client):
    url, _ = setup_game(client, "Hash Mayusculas")
    response = register(client, url, sha256=SHA.upper())
    assert response.status_code == 201
    assert response.json()["build"]["sha256"] == SHA
