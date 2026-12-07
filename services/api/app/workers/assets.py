"""Worker del museo de assets: la cola, la escritura en la base, CLIP y la crónica.

El trabajo pesado (normalizar, ficha técnica, miniatura, optimización por plataforma) lo hace el motor Node
(services/worker-assets) por HTTP interno; aquí se decide qué procesar, se guardan los resultados, se calculan
los embeddings de CLIP y los semáforos, y se avisa con un evento. Así la cadena de la crónica tiene un solo
dueño (Python) y el motor no necesita base de datos.

La cola es la tabla `asset_versions` (status = 'pending'). Cada versión se «alquila» unos minutos con
`FOR UPDATE SKIP LOCKED` (varios workers no se pisan) y se procesa fuera de la transacción: si el worker se
cae, el alquiler caduca y otro la retoma. Tras 3 intentos fallidos la versión queda en `failed`.
"""

import asyncio
import logging
import posixpath
from datetime import UTC, datetime
from typing import Protocol

import anyio
import httpx
from opentelemetry import trace
from opentelemetry.trace import StatusCode
from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app import assets as museum
from app import audit, tracing
from app.config import settings
from app.db import set_context
from app.models import Asset, AssetVariant, AssetVersion
from app.storage import Storage, get_storage
from app.workers.clip import Embedder
from app.workers.transcribe import _sessionmaker

log = logging.getLogger("gms.worker.assets")
MAX_ATTEMPTS = 3
LEASE = "20 minutes"


class EngineInputError(Exception):
    """El archivo no se puede procesar (no es un modelo, está roto…): no tiene sentido reintentar."""


class Engine(Protocol):
    async def process(self, request: dict) -> dict: ...


class HttpEngine:
    """El motor Node de assets (services/worker-assets)."""

    def __init__(self, url: str | None = None, timeout: float | None = None) -> None:
        self.url = url or settings.assets_engine_url
        self.timeout = timeout or settings.assets_engine_timeout_s

    async def process(self, request: dict) -> dict:
        async with httpx.AsyncClient(timeout=self.timeout) as client:
            response = await client.post(f"{self.url}/process", json=request)
        if response.status_code == 422:
            raise EngineInputError(response.json().get("error", "Modelo no válido"))
        response.raise_for_status()
        return response.json()


async def _claim(maker) -> dict | None:
    """Alquila la versión pendiente más antigua. Transacción corta: el procesado va fuera."""
    async with maker() as session, session.begin():
        row = (
            await session.execute(
                text(
                    f"""
                    UPDATE asset_versions SET locked_until = now() + interval '{LEASE}', attempts = attempts + 1
                    WHERE id = (
                        SELECT id FROM asset_versions
                        WHERE status = 'pending' AND (locked_until IS NULL OR locked_until < now())
                        ORDER BY uploaded_at NULLS FIRST, created_at
                        LIMIT 1 FOR UPDATE SKIP LOCKED
                    )
                    RETURNING id, studio_id, asset_id, number, attempts, original_key, source_format, sha256,
                        process_options
                    """
                )
            )
        ).first()
        if row is None:
            return None
        claimed = dict(row._mapping)
        await set_context(session, studio_id=claimed["studio_id"])
        asset = await session.get(Asset, claimed["asset_id"])
        claimed["asset"] = {
            "name": asset.name,
            "slug": asset.slug,
            "kind": asset.kind,
            "tags": list(asset.tags or []),
            "description": asset.description,
        }
        budgets = await museum.budgets_for(session, claimed["studio_id"])
        claimed["budgets"] = {p: museum.limits_only(b) for p, b in budgets[asset.kind].items()}
        return claimed


async def _fail(maker, job: dict, message: str) -> None:
    async with maker() as session, session.begin():
        await set_context(session, studio_id=job["studio_id"])
        version = await session.get(AssetVersion, job["id"])
        version.status, version.error, version.locked_until = "failed", message[:500], None
        version.processed_at = datetime.now(UTC)
        await audit.record(
            session,
            studio_id=job["studio_id"],
            actor_id=None,
            action="asset.processing_failed",
            resource_type="asset",
            resource_id=job["asset_id"],
            data={"name": job["asset"]["name"], "number": job["number"], "error": message[:200]},
        )


async def _retry_later(maker, job: dict) -> None:
    """Fallo pasajero (el motor no responde…): se reintenta en un rato, cada vez más tarde."""
    async with maker() as session, session.begin():
        await session.execute(
            text("UPDATE asset_versions SET locked_until = now() + make_interval(secs => :s) WHERE id = :id"),
            {"s": 30 * job["attempts"], "id": job["id"]},
        )


async def _similar(session: AsyncSession, job: dict, vector: str) -> list[dict]:
    """Posibles duplicados: otros assets del estudio cuya miniatura es casi idéntica."""
    rows = (
        await session.execute(
            text(
                """
                SELECT a.id, a.name, a.slug, v.number, 1 - (v.image_embedding <=> CAST(:q AS vector)) AS score
                FROM assets a
                JOIN asset_versions v ON v.asset_id = a.id AND v.number = a.current_version
                WHERE a.studio_id = :s AND a.id <> :asset AND v.image_embedding IS NOT NULL
                ORDER BY v.image_embedding <=> CAST(:q AS vector)
                LIMIT 5
                """
            ),
            {"q": vector, "s": job["studio_id"], "asset": job["asset_id"]},
        )
    ).all()
    return [
        {"asset_id": str(r.id), "name": r.name, "slug": r.slug, "version": r.number, "score": round(float(r.score), 4)}
        for r in rows
        if r.score >= settings.duplicate_threshold
    ]


async def _save(maker, job: dict, result: dict, image_vector: list[float] | None, text_vector: list[float] | None):
    async with maker() as session, session.begin():
        await set_context(session, studio_id=job["studio_id"])
        asset = await session.scalar(select(Asset).where(Asset.id == job["asset_id"]).with_for_update())
        version = await session.get(AssetVersion, job["id"])
        if version is None or version.status != "pending":
            return  # alguien la cambió mientras tanto (p. ej. se restableció la demo)
        previous = await session.scalar(
            select(AssetVersion.stats)
            .where(
                AssetVersion.asset_id == asset.id,
                AssetVersion.number < version.number,
                AssetVersion.status == "ready",
            )
            .order_by(AssetVersion.number.desc())
            .limit(1)
        )
        similar = await _similar(session, job, museum.vector_literal(image_vector)) if image_vector else []
        version.status = "ready"
        version.glb_key, version.glb_bytes = result["glb_key"], result["glb_bytes"]
        version.thumbnail_key = result["thumbnail_key"]
        version.stats, version.validation, version.checks = result["stats"], result["validation"], result["checks"]
        version.diff = museum.diff_stats(previous, result["stats"])
        version.similar = similar
        version.error, version.locked_until = None, None
        version.processed_at = datetime.now(UTC)
        await session.execute(delete(AssetVariant).where(AssetVariant.version_id == version.id))
        for variant in result["variants"]:
            session.add(
                AssetVariant(
                    studio_id=version.studio_id,
                    version_id=version.id,
                    platform=variant["platform"],
                    glb_key=variant["glb_key"],
                    glb_bytes=variant["glb_bytes"],
                    thumbnail_key=variant["thumbnail_key"],
                    stats=variant["stats"],
                    lods=variant["lods"],
                    steps=variant["steps"],
                    warnings=variant["warnings"],
                )
            )
        await session.flush()
        if image_vector or text_vector:
            await session.execute(
                text(
                    "UPDATE asset_versions SET image_embedding = CAST(:i AS vector), "
                    "text_embedding = CAST(:t AS vector) WHERE id = :id"
                ),
                {
                    "i": museum.vector_literal(image_vector) if image_vector else None,
                    "t": museum.vector_literal(text_vector) if text_vector else None,
                    "id": version.id,
                },
            )
        if version.number >= asset.current_version:
            asset.current_version = version.number
            await museum.refresh_platform_status(session, asset)
        asset.updated_at = datetime.now(UTC)
        summary = {p: s["status"] for p, s in asset.platform_status.items()}
        await audit.record(
            session,
            studio_id=asset.studio_id,
            actor_id=None,
            action="asset.processed",
            resource_type="asset",
            resource_id=asset.id,
            data={
                "name": asset.name,
                "number": version.number,
                "triangles": result["stats"].get("triangles", 0),
                "platforms": summary,
                "optimized": sorted(v["platform"] for v in result["variants"]),
            },
        )
        if similar:
            await audit.record(
                session,
                studio_id=asset.studio_id,
                actor_id=None,
                action="asset.duplicate_suspected",
                resource_type="asset",
                resource_id=asset.id,
                data={
                    "name": asset.name,
                    "number": version.number,
                    "like": similar[0]["name"],
                    "score": similar[0]["score"],
                },
            )


async def process_one(engine: Engine, storage: Storage, embedder: Embedder | None, maker=None) -> bool:
    """Procesa una versión pendiente. Devuelve False si no había ninguna."""
    maker = maker or _sessionmaker()
    job = await _claim(maker)
    if job is None:
        return False
    with tracing.tracer.start_as_current_span(
        "procesar asset",
        attributes={
            "gms.studio_id": str(job["studio_id"]),
            "gms.asset_id": str(job["asset_id"]),
            "gms.asset.version": job["number"],
            "gms.asset.kind": job["asset"]["kind"],
        },
    ) as span:
        if job["attempts"] > MAX_ATTEMPTS:
            await _fail(maker, job, f"No se pudo procesar tras {MAX_ATTEMPTS} intentos")
            return True
        try:
            result = await engine.process(
                {
                    "original_key": job["original_key"],
                    "source_format": job["source_format"],
                    "kind": job["asset"]["kind"],
                    "budgets": job["budgets"],
                    "output_prefix": posixpath.dirname(job["original_key"]),
                }
                | ({"options": job["process_options"]} if job.get("process_options") else {})
            )
        except EngineInputError as exc:
            await _fail(maker, job, str(exc))
            span.set_status(StatusCode.ERROR, "modelo no válido")
            return True
        except (httpx.HTTPError, KeyError, ValueError) as exc:
            log.warning("Motor de assets no disponible (intento %s): %s", job["attempts"], exc)
            span.record_exception(exc)
            span.set_status(StatusCode.ERROR, "motor no disponible")
            await _retry_later(maker, job)
            return True
        if result.get("sha256") and result["sha256"] != job["sha256"]:
            await _fail(maker, job, "El archivo recibido no coincide con su sha256: vuelve a subirlo")
            return True

        image_vector = text_vector = None
        if embedder is not None:
            with tracing.tracer.start_as_current_span("clip"):
                try:
                    thumbnail = await anyio.to_thread.run_sync(storage.get_object, result["thumbnail_key"])
                    # La miniatura de un audio es su onda: todas se parecen y no dice qué suena
                    if thumbnail and job["asset"]["kind"] != "audio":
                        image_vector = await anyio.to_thread.run_sync(embedder.image, thumbnail)
                    a = job["asset"]
                    phrase = museum.search_text(a["name"], a["kind"], a["tags"], a["description"])
                    text_vector = await anyio.to_thread.run_sync(embedder.text, phrase)
                except Exception as exc:  # noqa: BLE001 - sin embeddings el asset se ve igual (sin búsqueda)
                    log.warning("CLIP falló con el asset %s: %s", job["asset_id"], exc)
                    trace.get_current_span().record_exception(exc)
        await _save(maker, job, result, image_vector, text_vector)
        span.set_attribute("gms.asset.triangles", result["stats"].get("triangles", 0))
        span.set_attribute("gms.asset.variants", len(result["variants"]))
    log.info("Asset %s v%s procesado", job["asset"]["slug"], job["number"])
    return True


async def run(stop: asyncio.Event, embedder: Embedder | None, engine: Engine | None = None) -> None:
    engine = engine or HttpEngine()
    storage = get_storage()
    log.info("Worker de assets listo (motor en %s)", settings.assets_engine_url)
    while not stop.is_set():
        try:
            if await process_one(engine, storage, embedder):
                continue
        except Exception:  # noqa: BLE001
            log.warning("Worker de assets: reintento en 5 s", exc_info=True)
            await asyncio.sleep(5)
        try:
            await asyncio.wait_for(stop.wait(), timeout=2)
        except TimeoutError:
            pass
