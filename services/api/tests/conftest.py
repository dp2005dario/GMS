import asyncio
import os
import time
import uuid

import asyncpg
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

# Base de datos de pruebas (en CI la crea el servicio postgres del workflow).
os.environ.setdefault("DATABASE_URL", "postgresql://postgres:postgres@localhost:5432/gms_test")
os.environ.setdefault("GMS_APP_DB_PASSWORD", "test-app-password")
os.environ.setdefault(
    "APP_DATABASE_URL",
    f"postgresql://gms_app:{os.environ['GMS_APP_DB_PASSWORD']}@localhost:5432/gms_test",
)
os.environ.setdefault("GMS_ENV", "dev")
os.environ.setdefault("DEMO_PLAYERS", "false")
os.environ.setdefault("ROLLOUT_CONTROLLER", "false")
os.environ.setdefault("EVENTS_PUBLISHER", "false")
os.environ.setdefault("DEMO_ENABLED", "true")
os.environ.setdefault("OIDC_ISSUER", "http://keycloak.test/realms/gms")
os.environ.setdefault("OIDC_AUDIENCE", "gms-api")

# Par de claves que hace de «Keycloak» en los tests: firmamos tokens y la API los verifica.
SIGNING_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
OTHER_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)

import app.auth  # noqa: E402

app.auth.signing_key_for = lambda token: SIGNING_KEY.public_key()


class FakeStorage:
    """Almacenamiento en memoria: los tests «suben» archivos escribiendo en `objects`."""

    def __init__(self) -> None:
        self.objects: dict[str, int] = {}
        self.blobs: dict[str, bytes] = {}

    def ensure_bucket(self) -> None:
        pass

    def presign_put(self, key: str, expires_in: int) -> str:
        return f"http://storage.test/gms/{key}?X-Amz-Expires={expires_in}&X-Amz-Signature=put"

    def presign_get(self, key: str, expires_in: int, filename: str) -> str:
        return f"http://storage.test/gms/{key}?X-Amz-Expires={expires_in}&X-Amz-Signature=get"

    def object_size(self, key: str) -> int | None:
        return self.objects.get(key)

    def put_object(self, key: str, content: bytes, content_type: str = "application/octet-stream") -> None:
        self.objects[key] = len(content)
        self.blobs[key] = content

    def get_object(self, key: str) -> bytes | None:
        return self.blobs.get(key)

    def sizes(self, prefix: str):
        return [(k, n) for k, n in self.objects.items() if k.startswith(prefix)]

    def stream_object(self, key: str):
        blob = self.blobs.get(key)
        if blob is None:
            return None
        return iter([blob[i : i + 1024] for i in range(0, len(blob), 1024)] or [b""])

    def delete_prefix(self, prefix: str) -> int:
        keys = [k for k in self.objects if k.startswith(prefix)]
        for key in keys:
            self.objects.pop(key, None)
            self.blobs.pop(key, None)
        return len(keys)

    def delete_objects(self, keys: list[str]) -> int:
        for key in keys:
            self.objects.pop(key, None)
            self.blobs.pop(key, None)
        return len(keys)


FAKE_STORAGE = FakeStorage()

import app.storage  # noqa: E402

app.storage.get_storage = lambda: FAKE_STORAGE

OWNER_URL = os.environ["DATABASE_URL"]
APP_URL = os.environ["APP_DATABASE_URL"]


async def _reset_schema() -> None:
    conn = await asyncpg.connect(OWNER_URL)
    try:
        await conn.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public;")
    finally:
        await conn.close()


@pytest.fixture(scope="session", autouse=True)
def database():
    from alembic import command
    from alembic.config import Config

    asyncio.run(_reset_schema())
    here = os.path.dirname(os.path.dirname(__file__))
    config = Config(os.path.join(here, "alembic.ini"))
    config.set_main_option("script_location", os.path.join(here, "migrations"))
    command.upgrade(config, "head")


@pytest.fixture(scope="session")
def client(database):
    from fastapi.testclient import TestClient

    import app.routers.builds as builds_router
    from app.main import app
    from app.storage import _default_storage

    app.dependency_overrides[builds_router.get_storage] = lambda: FAKE_STORAGE
    _default_storage.cache_clear()
    with TestClient(app) as test_client:
        yield test_client


def make_token(email: str, *, key=None, **overrides) -> str:
    now = int(time.time())
    claims = {
        "iss": os.environ["OIDC_ISSUER"],
        "aud": ["gms-api", "account"],
        "sub": str(uuid.uuid5(uuid.NAMESPACE_DNS, email)),
        "email": email,
        "name": email.split("@")[0].title(),
        "iat": now,
        "exp": now + 900,
    } | overrides
    return jwt.encode(claims, key or SIGNING_KEY, algorithm="RS256")


def as_user(email: str, **overrides) -> dict:
    return {"Authorization": f"Bearer {make_token(email, **overrides)}"}


def sql(url: str, query: str, *args, context: dict | None = None):
    """Ejecuta una consulta directa contra la base, opcionalmente con contexto RLS."""

    async def run():
        conn = await asyncpg.connect(url)
        try:
            async with conn.transaction():
                for key, value in (context or {}).items():
                    await conn.execute("SELECT set_config($1, $2, true)", f"app.{key}", value)
                return await conn.fetch(query, *args)
        finally:
            await conn.close()

    return asyncio.run(run())
