"""Borrar un estudio entero: sus filas en todas las tablas y sus archivos. Lo usan el restablecimiento de la demo y
«Borrar mi cuenta» (los estudios en los que solo quedaba esa persona). Necesita la sesión del propietario de la base:
el rol de la aplicación no puede borrar la crónica."""

import logging
from uuid import UUID

import anyio
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.storage import get_storage

log = logging.getLogger(__name__)

# De hijas a madres (claves ajenas)
TABLES = (
    "outbox",
    "audit_log",
    "config_versions",
    "config_parameters",
    "api_keys",
    "rollout_checks",
    "rollouts",
    "releases",
    # El museo antes que las builds: un asset «En el juego» apunta a la suya
    "asset_set_members",
    "asset_sets",
    "asset_dependencies",
    "asset_pipelines",
    "asset_reviews",
    "asset_variants",
    "asset_versions",
    "assets",
    "asset_budgets",
    "builds",
    "bug_reports",
    "environments",
    "game_platforms",
    "games",
    "invitations",
    "permission_uses",
    "guard_rules",
    "access_agreements",
    "retention_rules",
    "memberships",
)


async def delete_studio(session: AsyncSession, studio_id: UUID) -> None:
    for table in TABLES:
        await session.execute(text(f"DELETE FROM {table} WHERE studio_id = :s"), {"s": studio_id})
    await session.execute(text("DELETE FROM studios WHERE id = :s"), {"s": studio_id})
    # Archivos del estudio (builds, repeticiones, notas de voz y modelos del museo)
    try:
        deleted = await anyio.to_thread.run_sync(get_storage().delete_prefix, f"studios/{studio_id}/")
        log.info("Archivos del estudio %s borrados: %d", studio_id, deleted)
    except Exception:  # noqa: BLE001 - las filas ya no apuntan a ellos; se pueden limpiar después
        log.warning("No se pudieron borrar los archivos del estudio %s", studio_id, exc_info=True)
