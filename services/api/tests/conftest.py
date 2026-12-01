import asyncio
import os

import asyncpg
import pytest

# Base de datos de pruebas (en CI la crea el servicio postgres del workflow).
os.environ.setdefault("DATABASE_URL", "postgresql://postgres:postgres@localhost:5432/gms_test")
os.environ.setdefault("GMS_APP_DB_PASSWORD", "test-app-password")
os.environ.setdefault(
    "APP_DATABASE_URL",
    f"postgresql://gms_app:{os.environ['GMS_APP_DB_PASSWORD']}@localhost:5432/gms_test",
)
os.environ.setdefault("GMS_ENV", "dev")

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

    from app.main import app

    with TestClient(app) as test_client:
        yield test_client


def as_user(email: str) -> dict:
    return {"X-Dev-User": email}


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
