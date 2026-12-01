import time

from tests.conftest import OTHER_KEY, as_user, make_token


def test_missing_token_is_rejected(client):
    response = client.get("/v1/me")
    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"


def test_valid_token_creates_local_user(client):
    response = client.get("/v1/me", headers=as_user("carla@cronos.dev"))
    assert response.status_code == 200
    assert response.json()["email"] == "carla@cronos.dev"
    assert response.json()["display_name"] == "Carla"
    # El mismo usuario en un segundo inicio de sesión: misma cuenta, no una nueva.
    again = client.get("/v1/me", headers=as_user("carla@cronos.dev"))
    assert again.json()["id"] == response.json()["id"]


def test_rejects_token_signed_by_someone_else(client):
    token = make_token("intruso@evil.dev", key=OTHER_KEY)
    assert client.get("/v1/me", headers={"Authorization": f"Bearer {token}"}).status_code == 401


def test_rejects_expired_token(client):
    past = int(time.time()) - 3600
    headers = as_user("carla@cronos.dev", iat=past - 900, exp=past)
    assert client.get("/v1/me", headers=headers).status_code == 401


def test_rejects_token_for_another_audience(client):
    assert client.get("/v1/me", headers=as_user("carla@cronos.dev", aud="otra-app")).status_code == 401


def test_rejects_token_from_another_issuer(client):
    headers = as_user("carla@cronos.dev", iss="http://falso.test/realms/gms")
    assert client.get("/v1/me", headers=headers).status_code == 401


def test_public_config_tells_clients_where_to_log_in(client):
    config = client.get("/v1/config").json()
    assert config["oidc_issuer"].endswith("/realms/gms")
    assert config["cli_client_id"] == "gms-cli"
