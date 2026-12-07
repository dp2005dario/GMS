"""Museo de assets: subir modelos, texturas, animaciones, audio e interfaz; su ficha y su presupuesto por plataforma;
buscarlos, revisarlos, moverlos por la cadena de entrega, sus dependencias y sus conjuntos.

Subida en dos pasos, como las builds: `POST /assets` (o `/assets/{id}/versions`) devuelve una URL firmada;
el cliente sube el archivo directamente al almacenamiento y llama a `.../complete`. Desde ahí el worker de
assets lo procesa en segundo plano y avisa con un evento cuando termina (la web se actualiza sola).

Roles: suben y comentan owner, admin, developer y artist; aprueban o piden cambios owner y admin.
Al aprobar una fase de la cadena de entrega (Concepto → Modelado → …), el asset pasa a la siguiente y se avisa a su
responsable (evento y correo).
"""

import base64
import logging
import posixpath
from datetime import UTC, datetime
from uuid import UUID

import anyio
import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import StreamingResponse
from sqlalchemy import func, or_, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app import assets as museum
from app import audit, avatars, mailer
from app.auth import require, studio_member
from app.config import settings
from app.db import get_session
from app.ids import uuid7
from app.models import (
    ASSET_KINDS,
    DEFAULT_STAGES,
    PLATFORMS,
    Asset,
    AssetBudget,
    AssetDependency,
    AssetPipeline,
    AssetReview,
    AssetSet,
    AssetSetMember,
    AssetVariant,
    AssetVersion,
    Build,
    Game,
    Membership,
    User,
)
from app.permissions import roles_for
from app.schemas import (
    FORMATS_BY_KIND,
    AssetBudgetIn,
    AssetCreate,
    AssetDependencyIn,
    AssetDetail,
    AssetFileIn,
    AssetInGameIn,
    AssetKind,
    AssetOut,
    AssetPage,
    AssetPipelineIn,
    AssetProcessOptions,
    AssetReviewIn,
    AssetReviewOut,
    AssetSetIn,
    AssetStageIn,
    AssetUpdate,
    AssetUploadTicket,
    AssetVariantOut,
    AssetVersionOut,
    Platform,
    ReviewStatus,
    slugify,
)
from app.storage import Storage, get_storage

log = logging.getLogger("gms.assets")
router = APIRouter(prefix="/v1/studios/{studio_id}", tags=["Assets"])

UPLOADERS = roles_for("assets.upload")
APPROVERS = roles_for("assets.approve")
THUMBNAIL_TTL = 3600


# ---------- Búsqueda semántica (CLIP en el worker de IA) ----------


async def embed_text(query: str) -> list[float] | None:
    """Embedding CLIP multilingüe de una frase. None si el worker de IA no responde (se busca por texto)."""
    try:
        async with httpx.AsyncClient(timeout=settings.embed_timeout_s) as client:
            response = await client.post(f"{settings.ai_worker_url}/embed/text", json={"text": query})
            response.raise_for_status()
            return response.json()["vector"]
    except (httpx.HTTPError, KeyError, ValueError):
        log.warning("Búsqueda semántica no disponible: se busca por texto", exc_info=True)
        return None


def get_text_embedder():
    return embed_text


# ---------- Utilidades ----------


async def _asset(session: AsyncSession, studio_id: UUID, ref: str, *, lock: bool = False) -> Asset:
    """Un asset por su id o por su identificador corto (slug)."""
    try:
        condition = Asset.id == UUID(ref)
    except ValueError:
        condition = Asset.slug == ref
    query = select(Asset).where(Asset.studio_id == studio_id, condition)
    if lock:
        query = query.with_for_update()
    asset = await session.scalar(query)
    if asset is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Asset no encontrado")
    return asset


async def _version(session: AsyncSession, asset: Asset, number: int | None) -> AssetVersion:
    number = number or asset.current_version
    version = await session.scalar(
        select(AssetVersion).where(AssetVersion.asset_id == asset.id, AssetVersion.number == number)
    )
    if version is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"El asset no tiene versión {number}")
    return version


async def _sign(storage: Storage | None, key: str | None, filename: str) -> str | None:
    if not storage or not key:
        return None
    try:
        return await anyio.to_thread.run_sync(storage.presign_get, key, THUMBNAIL_TTL, filename)
    except Exception:  # noqa: BLE001 - sin almacenamiento, la ficha se ve igual (sin miniatura)
        return None


KIND_FILES = {
    "texture": ".png, .jpg, .webp o .ktx2",
    "ui": ".png, .jpg, .webp o .svg",
    "audio": ".wav, .ogg o .mp3",
}


def _source_format(body: AssetFileIn, kind: str) -> str:
    allowed = FORMATS_BY_KIND[kind]
    try:
        fmt = body.source_format
    except ValueError:
        fmt = None
    if fmt not in allowed:
        files = KIND_FILES.get(kind, ".glb, .gltf o .fbx")
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"Formato no admitido: sube un {files}")
    return fmt


async def _duplicate_of(session: AsyncSession, studio_id: UUID, sha256: str) -> None:
    """Mismo contenido que una versión ya subida: no se guarda dos veces."""
    row = (
        await session.execute(
            select(Asset.name, Asset.slug, AssetVersion.number)
            .join(Asset, Asset.id == AssetVersion.asset_id)
            .where(
                AssetVersion.studio_id == studio_id,
                AssetVersion.sha256 == sha256,
                AssetVersion.status != "pending_upload",
            )
        )
    ).first()
    if row:
        raise HTTPException(
            status.HTTP_409_CONFLICT, f"Ese archivo ya está en el museo: «{row.name}» v{row.number} ({row.slug})"
        )


MEDIA_TYPES = {
    "glb": "model/gltf-binary",
    "gltf": "model/gltf+json",
    "fbx": "application/octet-stream",
    "png": "image/png",
    "jpg": "image/jpeg",
    "webp": "image/webp",
    "ktx2": "image/ktx2",
    "svg": "image/svg+xml",
    "wav": "audio/wav",
    "ogg": "audio/ogg",
    "mp3": "audio/mpeg",
}


def _ext(key: str) -> str:
    """Extensión del archivo guardado (el GLB de un modelo; la imagen o el sonido tal cual en los demás)."""
    return posixpath.splitext(key)[1].lstrip(".").lower() or "glb"


def _new_version(asset: Asset, number: int, body: AssetFileIn, fmt: str, user_id: UUID) -> AssetVersion:
    version_id = uuid7()
    key = f"studios/{asset.studio_id}/assets/{asset.id}/v{number}-{version_id}/original.{fmt}"
    return AssetVersion(
        id=version_id,
        studio_id=asset.studio_id,
        asset_id=asset.id,
        number=number,
        status="pending_upload",
        source_format=fmt,
        filename=body.filename,
        original_key=key,
        original_bytes=body.size_bytes,
        sha256=body.sha256,
        note=body.note,
        origin=body.origin,
        checks=[],
        diff=[],
        similar=[],
        uploaded_by=user_id,
    )


async def _ticket(asset: Asset, version: AssetVersion, storage: Storage) -> dict:
    ttl = settings.upload_url_ttl_s
    url = await anyio.to_thread.run_sync(storage.presign_put, version.original_key, ttl)
    return {
        "asset": AssetOut.model_validate(asset),
        "version": AssetVersionOut.model_validate(version),
        "upload_url": url,
        "method": "PUT",
        "expires_in": ttl,
    }


async def _version_out(version: AssetVersion, variants: list[AssetVariant], storage: Storage | None) -> dict:
    out = AssetVersionOut.model_validate(version).model_dump()
    out["thumbnail_url"] = await _sign(storage, version.thumbnail_key, f"v{version.number}.webp")
    out["variants"] = []
    for variant in sorted(variants, key=lambda v: PLATFORMS.index(v.platform)):
        item = AssetVariantOut.model_validate(variant).model_dump()
        item["thumbnail_url"] = await _sign(
            storage, variant.thumbnail_key, f"v{version.number}-{variant.platform}.webp"
        )
        # Las claves internas del almacenamiento no salen de la API
        item["lods"] = [{k: v for k, v in lod.items() if k != "key"} for lod in variant.lods]
        out["variants"].append(item)
    return out


# ---------- Subida ----------


@router.post("/assets", response_model=AssetUploadTicket, status_code=status.HTTP_201_CREATED)
async def register_asset(
    body: AssetCreate,
    membership: Membership = Depends(require("assets.upload")),
    session: AsyncSession = Depends(get_session),
    storage: Storage = Depends(get_storage),
) -> dict:
    fmt = _source_format(body, body.kind)
    studio_id = membership.studio_id
    if membership.game_ids is not None and body.game_id is None:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "Tu pase es para algunos juegos: el asset tiene que ser de uno de ellos",
        )
    if body.game_id is not None:
        game = await session.scalar(select(Game).where(Game.id == body.game_id, Game.studio_id == studio_id))
        if game is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Juego no encontrado")
    await _duplicate_of(session, studio_id, body.sha256)
    base = slugify(body.name)[:50] or "asset"
    taken = set(
        await session.scalars(select(Asset.slug).where(Asset.studio_id == studio_id, Asset.slug.like(f"{base}%")))
    )
    slug = base if base not in taken else next(f"{base}-{n}" for n in range(2, 10_000) if f"{base}-{n}" not in taken)
    asset = Asset(
        id=uuid7(),
        studio_id=studio_id,
        game_id=body.game_id,
        name=body.name,
        slug=slug,
        kind=body.kind,
        tags=body.tags,
        description=body.description,
        license=body.license,
        author=body.author,
        source_url=body.source_url,
        review_status="wip",
        current_version=0,
        platform_status={},
        created_by=membership.user_id,
        owner_id=membership.user_id,
        stage=museum.initial_stage(body.kind, await stages_for(session, studio_id)),
        stage_owners={},
    )
    # Un pase por juegos no ve los slugs de los demás juegos (RLS): si choca, se prueba con un sufijo
    for attempt in range(5):
        try:
            async with session.begin_nested():
                session.add(asset)
                await session.flush()
            break
        except IntegrityError:
            if attempt == 4:
                raise HTTPException(status.HTTP_409_CONFLICT, "No se pudo dar un identificador al asset") from None
            asset.slug = slug = f"{base}-{uuid7().hex[-5:]}"
    version = _new_version(asset, 1, body, fmt, membership.user_id)
    session.add(version)
    await session.flush()
    await audit.record(
        session,
        studio_id=studio_id,
        actor_id=membership.user_id,
        action="asset.created",
        resource_type="asset",
        resource_id=asset.id,
        data={"name": asset.name, "slug": slug, "kind": asset.kind, "sha256": body.sha256},
    )
    await session.refresh(asset)
    await session.refresh(version)
    return await _ticket(asset, version, storage)


@router.post("/assets/{asset_ref}/versions", response_model=AssetUploadTicket, status_code=status.HTTP_201_CREATED)
async def register_version(
    asset_ref: str,
    body: AssetFileIn,
    membership: Membership = Depends(require("assets.upload")),
    session: AsyncSession = Depends(get_session),
    storage: Storage = Depends(get_storage),
) -> dict:
    # Bloquear el asset garantiza números de versión correlativos aunque suban dos a la vez
    asset = await _asset(session, membership.studio_id, asset_ref, lock=True)
    fmt = _source_format(body, asset.kind)
    await _duplicate_of(session, membership.studio_id, body.sha256)
    number = (await session.scalar(select(func.max(AssetVersion.number)).where(AssetVersion.asset_id == asset.id))) or 0
    version = _new_version(asset, number + 1, body, fmt, membership.user_id)
    session.add(version)
    await session.flush()
    await session.refresh(version)
    return await _ticket(asset, version, storage)


@router.post("/assets/{asset_ref}/versions/{number}/complete", response_model=AssetVersionOut)
async def complete_upload(
    asset_ref: str,
    number: int,
    membership: Membership = Depends(require("assets.upload")),
    session: AsyncSession = Depends(get_session),
    storage: Storage = Depends(get_storage),
) -> dict:
    asset = await _asset(session, membership.studio_id, asset_ref, lock=True)
    version = await _version(session, asset, number)
    if version.status != "pending_upload":
        raise HTTPException(status.HTTP_409_CONFLICT, f"La versión ya está en estado «{version.status}»")
    size = await anyio.to_thread.run_sync(storage.object_size, version.original_key)
    if size is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Todavía no se ha recibido el archivo")
    if size != version.original_bytes:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            f"El archivo pesa {size} bytes y se declararon {version.original_bytes}",
        )
    sha256, version_id = version.sha256, version.id
    version.status = "pending"
    version.uploaded_at = datetime.now(UTC)
    try:
        await session.flush()
    except IntegrityError:
        # Otra subida con el mismo contenido terminó antes (índice único por estudio y sha256)
        raise HTTPException(status.HTTP_409_CONFLICT, f"Ese archivo ya está en el museo ({sha256[:12]}…)") from None
    # Una versión nueva vuelve a necesitar revisión si el asset ya estaba revisado
    if asset.review_status in ("approved", "changes_requested"):
        asset.review_status = "review"
    asset.updated_at = datetime.now(UTC)
    await audit.record(
        session,
        studio_id=asset.studio_id,
        actor_id=membership.user_id,
        action="asset.uploaded",
        resource_type="asset",
        resource_id=asset.id,
        data={"name": asset.name, "number": number, "bytes": size, "format": version.source_format},
    )
    version = await session.get(AssetVersion, version_id)
    return await _version_out(version, [], None)


@router.post("/assets/{asset_ref}/versions/{number}/reprocess", response_model=AssetVersionOut)
async def reprocess_version(
    asset_ref: str,
    number: int,
    body: AssetProcessOptions | None = None,
    membership: Membership = Depends(require("assets.upload")),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Vuelve a pasar la versión por el pipeline (p. ej. tras cambiar los presupuestos). Con opciones, es
    «Generar versión optimizada»: qué pasos aplicar (texturas, LOD, compresión) y para qué plataformas."""
    asset = await _asset(session, membership.studio_id, asset_ref)
    version = await _version(session, asset, number)
    if version.status not in ("ready", "failed"):
        raise HTTPException(status.HTTP_409_CONFLICT, f"La versión está en estado «{version.status}»")
    version.status, version.attempts, version.locked_until, version.error = "pending", 0, None, None
    version.process_options = body.model_dump() if body else None
    await audit.record(
        session,
        studio_id=asset.studio_id,
        actor_id=membership.user_id,
        action="asset.reprocess_requested",
        resource_type="asset",
        resource_id=asset.id,
        data={"name": asset.name, "number": number} | ({"options": body.model_dump()} if body else {}),
    )
    return await _version_out(version, [], None)


# ---------- Consulta ----------


def _encode_cursor(updated_at: datetime, asset_id: UUID) -> str:
    return base64.urlsafe_b64encode(f"{updated_at.isoformat()}|{asset_id}".encode()).decode()


def _decode_cursor(cursor: str) -> tuple[datetime, UUID]:
    try:
        stamp, asset_id = base64.urlsafe_b64decode(cursor.encode()).decode().split("|")
        return datetime.fromisoformat(stamp), UUID(asset_id)
    except ValueError:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Cursor no válido") from None


def _filters(
    studio_id: UUID,
    kind: str | None,
    review_status: str | None,
    game_id: UUID | None,
    studio_wide: bool,
    tag: str | None,
    red: str | None,
    q: str | None,
) -> list:
    conditions = [Asset.studio_id == studio_id]
    if kind:
        conditions.append(Asset.kind == kind)
    if review_status:
        conditions.append(Asset.review_status == review_status)
    if game_id:
        conditions.append(Asset.game_id == game_id)
    if studio_wide:
        conditions.append(Asset.game_id.is_(None))
    if tag:
        conditions.append(Asset.tags.contains([tag.lower()]))
    if red:
        conditions.append(Asset.platform_status[red]["status"].astext == "red")
    if q:
        like = f"%{q.strip()}%"
        conditions.append(
            or_(
                Asset.name.ilike(like), Asset.description.ilike(like), func.array_to_string(Asset.tags, " ").ilike(like)
            )
        )
    return conditions


async def _dependency_graph(session: AsyncSession, studio_id: UUID) -> tuple[dict, dict]:
    """Grafo de bloqueos del estudio y lo mínimo de cada asset implicado (fase, responsables, estado, nombre)."""
    edges = (
        await session.execute(
            select(AssetDependency.asset_id, AssetDependency.blocks_id).where(AssetDependency.studio_id == studio_id)
        )
    ).all()
    if not edges:
        return {}, {}
    ids = {a for edge in edges for a in edge}
    rows = (
        await session.execute(
            select(
                Asset.id, Asset.name, Asset.slug, Asset.stage, Asset.stage_owners, Asset.owner_id, Asset.review_status
            ).where(Asset.id.in_(ids))
        )
    ).all()
    info = {r.id: dict(r._mapping) for r in rows}
    return museum.blocked_by_graph(edges), info


async def _outs(session: AsyncSession, assets: list[Asset], storage: Storage | None) -> list[dict]:
    """Assets para listados: con la miniatura de su versión actual, si hay una versión procesándose y su prioridad
    (a cuántas personas desbloquea)."""
    if not assets:
        return []
    graph, info = await _dependency_graph(session, assets[0].studio_id)
    ids = [a.id for a in assets]
    thumbs = dict(
        (
            await session.execute(
                select(AssetVersion.asset_id, AssetVersion.thumbnail_key)
                .join(Asset, Asset.id == AssetVersion.asset_id)
                .where(AssetVersion.asset_id.in_(ids), AssetVersion.number == Asset.current_version)
            )
        ).all()
    )
    busy = set(
        await session.scalars(
            select(AssetVersion.asset_id).where(AssetVersion.asset_id.in_(ids), AssetVersion.status == "pending")
        )
    )
    outs = []
    for asset in assets:
        out = AssetOut.model_validate(asset).model_dump()
        out["thumbnail_url"] = await _sign(storage, thumbs.get(asset.id), f"{asset.slug}.webp")
        out["processing"] = asset.id in busy
        if graph:
            out["unblocks"] = museum.unblocks(asset.id, graph, info)
            out["blocks"] = sorted(info[b]["name"] for b in graph.get(asset.id, ()) if b in info)
        outs.append(out)
    return outs


# Orden de «lo que necesita decisión»: en revisión, luego cambios pedidos, en progreso, aprobado y en el juego
DECISION_ORDER = {"review": 0, "changes_requested": 1, "wip": 2, "approved": 3, "in_game": 4}


@router.get("/assets", response_model=AssetPage)
async def list_assets(
    kind: AssetKind | None = None,
    review_status: ReviewStatus | None = Query(default=None, alias="status"),
    game_id: UUID | None = None,
    studio_wide: bool = Query(default=False, description="Solo los assets de todo el estudio (sin juego)"),
    tag: str | None = None,
    red: Platform | None = Query(default=None, description="Solo los que siguen en rojo en esta plataforma"),
    q: str | None = Query(
        default=None, max_length=100, description="Texto en el nombre, la descripción o las etiquetas"
    ),
    group: str | None = Query(
        default=None, pattern="^(models|texture|animation|audio|ui)$", description="Pestaña del museo"
    ),
    sort: str = Query(
        default="recent",
        pattern="^(recent|priority)$",
        description="priority: primero lo que necesita decisión y lo que más gente desbloquea (sin cursor)",
    ),
    cursor: str | None = None,
    limit: int = Query(default=48, ge=1, le=100),
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
    storage: Storage = Depends(get_storage),
) -> dict:
    conditions = _filters(membership.studio_id, kind, review_status, game_id, studio_wide, tag, red, q)
    if group == "models":
        conditions.append(Asset.kind.in_(museum.MODEL_KINDS))
    elif group:
        conditions.append(Asset.kind == group)
    total = await session.scalar(select(func.count()).select_from(Asset).where(*conditions))
    if sort == "priority":
        assets = list(await session.scalars(select(Asset).where(*conditions).limit(200)))
        items = await _outs(session, assets, storage)
        items.sort(
            key=lambda a: (
                DECISION_ORDER.get(a["review_status"], 9),
                -a["unblocks"],
                -a["updated_at"].timestamp(),
            )
        )
        return {"items": items[:limit], "next_cursor": None, "total": total}
    query = select(Asset).where(*conditions)
    if cursor:
        stamp, last_id = _decode_cursor(cursor)
        query = query.where(or_(Asset.updated_at < stamp, (Asset.updated_at == stamp) & (Asset.id < last_id)))
    assets = list(await session.scalars(query.order_by(Asset.updated_at.desc(), Asset.id.desc()).limit(limit + 1)))
    next_cursor = _encode_cursor(assets[limit - 1].updated_at, assets[limit - 1].id) if len(assets) > limit else None
    return {"items": await _outs(session, assets[:limit], storage), "next_cursor": next_cursor, "total": total}


@router.get("/assets/search", response_model=AssetPage)
async def search_assets(
    q: str = Query(min_length=2, max_length=200, examples=["espada dorada con gemas"]),
    kind: AssetKind | None = None,
    game_id: UUID | None = None,
    limit: int = Query(default=24, ge=1, le=100),
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
    storage: Storage = Depends(get_storage),
    embedder=Depends(get_text_embedder),
) -> dict:
    """Búsqueda en lenguaje natural: CLIP compara la frase con la miniatura y, encima, cuentan las palabras de la
    frase que aparecen en el nombre, las etiquetas o la descripción.

    Si el worker de IA no está disponible, busca solo por texto en el nombre, la descripción y las etiquetas.
    """
    vector = await embedder(q)
    if vector is None:
        conditions = _filters(membership.studio_id, kind, None, game_id, False, None, None, q)
        assets = list(await session.scalars(select(Asset).where(*conditions).order_by(Asset.name).limit(limit)))
        return {"items": await _outs(session, assets, storage), "next_cursor": None, "total": len(assets)}
    # Medido con los modelos reales: la similitud frase ↔ miniatura ronda 0,2-0,35 y separa bien lo que se ve
    # («soldado con casco» → el capitán). La de frase ↔ descripción (texto-texto) da 0,86-0,97 para todo y no
    # distingue nada, así que no se usa. Y el CLIP multilingüe flojea con palabras poco comunes en español
    # («cofre», «tonel»): por eso cada palabra de la frase que esté en el nombre o las etiquetas suma.
    words = museum.query_words(q)
    extra = ""
    params: dict = {"q": museum.vector_literal(vector), "s": membership.studio_id, "n": limit, "words": words}
    if kind:
        extra += " AND a.kind = :kind"
        params["kind"] = kind
    if game_id:
        extra += " AND a.game_id = :game"
        params["game"] = game_id
    rows = (
        await session.execute(
            text(
                f"""
                SELECT a.id,
                       COALESCE(1 - (v.image_embedding <=> CAST(:q AS vector)), 0)
                       + {museum.WORD_WEIGHT} * (
                           SELECT count(*) FROM unnest(CAST(:words AS text[])) w
                           WHERE strpos({museum.NORMALIZED_SQL}, w) > 0
                       )::float / greatest(cardinality(CAST(:words AS text[])), 1) AS score
                FROM assets a
                JOIN asset_versions v ON v.asset_id = a.id AND v.number = a.current_version
                WHERE a.studio_id = :s AND (v.image_embedding IS NOT NULL OR a.kind = 'audio'){extra}
                ORDER BY score DESC
                LIMIT :n
                """
            ),
            params,
        )
    ).all()
    scores = {row.id: float(row.score) for row in rows}
    assets = {a.id: a for a in await session.scalars(select(Asset).where(Asset.id.in_(scores)))}
    ordered = [assets[i] for i in scores if i in assets]
    items = await _outs(session, ordered, storage)
    for item in items:
        item["score"] = round(scores[item["id"]], 4)
    return {"items": items, "next_cursor": None, "total": len(items)}


@router.get("/assets/{asset_ref}", response_model=AssetDetail)
async def get_asset(
    asset_ref: str,
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
    storage: Storage = Depends(get_storage),
) -> dict:
    asset = await _asset(session, membership.studio_id, asset_ref)
    versions = list(
        await session.scalars(
            select(AssetVersion)
            .where(AssetVersion.asset_id == asset.id, AssetVersion.status != "pending_upload")
            .order_by(AssetVersion.number.desc())
        )
    )
    variants: dict[UUID, list[AssetVariant]] = {}
    for variant in await session.scalars(
        select(AssetVariant).where(AssetVariant.version_id.in_([v.id for v in versions]))
    ):
        variants.setdefault(variant.version_id, []).append(variant)
    reviews = (
        await session.execute(
            select(AssetReview, User.display_name, User.avatar_key)
            .outerjoin(User, User.id == AssetReview.author_id)
            .where(AssetReview.asset_id == asset.id)
            .order_by(AssetReview.created_at)
        )
    ).all()
    out = (await _outs(session, [asset], storage))[0]
    out["versions"] = [await _version_out(v, variants.get(v.id, []), storage) for v in versions]
    out["reviews"] = [
        AssetReviewOut.model_validate(review).model_copy(
            update={"author_name": name, "author_avatar": avatars.url_for_key(key)}
        )
        for review, name, key in reviews
    ]
    ready = {v.number: v.stats for v in versions if v.status == "ready" and v.stats}
    out["goals"] = museum.goals_for(
        [
            {"id": r.id, "version_number": r.version_number, "goal": r.goal, "body": r.body, "author_name": name}
            for r, name, _ in reviews
        ],
        ready,
    )
    out["pipeline"] = await _pipeline_out(session, asset)
    out["dependencies"] = await _dependencies_out(session, asset)
    out["sets"] = await _sets_out(session, membership.studio_id, asset_id=asset.id, storage=storage)
    if asset.in_game_build_id:
        build = await session.get(Build, asset.in_game_build_id)
        if build:
            out["in_game_build"] = {
                "id": str(build.id),
                "number": build.number,
                "platform": build.platform,
                "version": build.version,
            }
    return out


async def stages_for(session: AsyncSession, studio_id: UUID) -> list[str]:
    row = await session.get(AssetPipeline, studio_id)
    return list(row.stages) if row else list(DEFAULT_STAGES)


async def _people(session: AsyncSession, ids) -> dict:
    ids = {UUID(str(i)) for i in ids if i}
    if not ids:
        return {}
    users = await session.scalars(select(User).where(User.id.in_(ids)))
    return {str(u.id): {"id": str(u.id), "name": u.display_name, "avatar": avatars.url(u)} for u in users}


async def _pipeline_out(session: AsyncSession, asset: Asset) -> dict:
    stages = await stages_for(session, asset.studio_id)
    owners = asset.stage_owners or {}
    people = await _people(session, [*owners.values(), asset.owner_id])
    current = min(asset.stage, len(stages) - 1)
    return {
        "stages": [
            {
                "index": i,
                "name": name,
                "state": "done" if i < current else "current" if i == current else "next",
                "owner": people.get(str(owners.get(str(i)) or "")),
            }
            for i, name in enumerate(stages)
        ],
        "current": current,
        # Responsable de la fase actual (o, si no hay, el del asset)
        "responsible": people.get(str(owners.get(str(current)) or asset.owner_id or "")),
    }


async def _dependencies_out(session: AsyncSession, asset: Asset) -> dict:
    async def side(column_from, column_to) -> list[dict]:
        rows = (
            await session.execute(
                select(Asset.slug, Asset.name, Asset.kind, Asset.review_status)
                .join(AssetDependency, column_to == Asset.id)
                .where(column_from == asset.id)
                .order_by(Asset.name)
            )
        ).all()
        return [dict(r._mapping) for r in rows]

    return {
        "blocks": await side(AssetDependency.asset_id, AssetDependency.blocks_id),
        "blocked_by": await side(AssetDependency.blocks_id, AssetDependency.asset_id),
    }


async def _sets_out(
    session: AsyncSession,
    studio_id: UUID,
    asset_id: UUID | None = None,
    game_id: UUID | None = None,
    storage: Storage | None = None,
) -> list[dict]:
    """Conjuntos (todos, de un juego o los que incluyen un asset) con la suma de triángulos por plataforma."""
    query = select(AssetSet).where(AssetSet.studio_id == studio_id).order_by(AssetSet.created_at)
    if asset_id:
        query = query.where(AssetSet.id.in_(select(AssetSetMember.set_id).where(AssetSetMember.asset_id == asset_id)))
    if game_id:
        query = query.where(AssetSet.game_id == game_id)
    sets = list(await session.scalars(query))
    if not sets:
        return []
    budgets = await museum.budgets_for(session, studio_id)
    out = []
    for item in sets:
        rows = (
            await session.execute(
                select(
                    Asset.id,
                    Asset.slug,
                    Asset.name,
                    Asset.kind,
                    AssetVersion.id.label("version_id"),
                    AssetVersion.stats,
                    AssetVersion.thumbnail_key,
                )
                .join(AssetSetMember, AssetSetMember.asset_id == Asset.id)
                .outerjoin(
                    AssetVersion,
                    (AssetVersion.asset_id == Asset.id) & (AssetVersion.number == Asset.current_version),
                )
                .where(AssetSetMember.set_id == item.id)
                .order_by(Asset.name)
            )
        ).all()
        variants: dict = {}
        version_ids = [r.version_id for r in rows if r.version_id]
        if version_ids:
            for v in await session.scalars(select(AssetVariant).where(AssetVariant.version_id.in_(version_ids))):
                variants.setdefault(v.version_id, {})[v.platform] = v.stats
        members = [{"kind": r.kind, "stats": r.stats or {}, "variants": variants.get(r.version_id, {})} for r in rows]
        out.append(
            {
                "id": str(item.id),
                "name": item.name,
                "game_id": str(item.game_id) if item.game_id else None,
                "members": [
                    {
                        "slug": r.slug,
                        "name": r.name,
                        "kind": r.kind,
                        "triangles": (r.stats or {}).get("triangles", 0),
                        "thumbnail_url": await _sign(storage, r.thumbnail_key, f"{r.slug}.webp"),
                    }
                    for r in rows
                ],
                "totals": museum.set_totals(members, item.max_triangles or {}, budgets),
            }
        )
    return out


@router.get("/assets/{asset_ref}/similar", response_model=AssetPage)
async def similar_assets(
    asset_ref: str,
    limit: int = Query(default=8, ge=1, le=50),
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
    storage: Storage = Depends(get_storage),
) -> dict:
    """«Parecidos a este»: los assets cuya miniatura más se parece (CLIP, similitud del coseno)."""
    asset = await _asset(session, membership.studio_id, asset_ref)
    rows = (
        await session.execute(
            text(
                """
                SELECT a.id, 1 - (v.image_embedding <=> me.image_embedding) AS score
                FROM asset_versions me
                JOIN assets a ON a.studio_id = me.studio_id AND a.id <> me.asset_id
                JOIN asset_versions v ON v.asset_id = a.id AND v.number = a.current_version
                WHERE me.asset_id = :asset AND me.number = :number
                  AND me.image_embedding IS NOT NULL AND v.image_embedding IS NOT NULL
                ORDER BY v.image_embedding <=> me.image_embedding
                LIMIT :n
                """
            ),
            {"asset": asset.id, "number": asset.current_version, "n": limit},
        )
    ).all()
    scores = {row.id: float(row.score) for row in rows}
    found = {a.id: a for a in await session.scalars(select(Asset).where(Asset.id.in_(scores)))}
    items = await _outs(session, [found[i] for i in scores if i in found], storage)
    for item in items:
        item["score"] = round(scores[item["id"]], 4)
    return {"items": items, "next_cursor": None, "total": len(items)}


@router.get("/assets/{asset_ref}/model", response_class=StreamingResponse)
async def get_model(
    asset_ref: str,
    version: int | None = Query(default=None, ge=1),
    platform: Platform | None = Query(default=None, description="La variante optimizada de esta plataforma"),
    lod: int = Query(default=0, ge=0, le=2),
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
    storage: Storage = Depends(get_storage),
) -> StreamingResponse:
    """El archivo para el visor (GLB; o la imagen o el sonido). Pasa por la API para no depender de CORS."""
    asset = await _asset(session, membership.studio_id, asset_ref)
    v = await _version(session, asset, version)
    if v.status != "ready" or not v.glb_key:
        raise HTTPException(status.HTTP_409_CONFLICT, "Esta versión aún no está procesada")
    key, name = v.glb_key, f"{asset.slug}-v{v.number}.{_ext(v.glb_key)}"
    if platform:
        variant = await session.scalar(
            select(AssetVariant).where(AssetVariant.version_id == v.id, AssetVariant.platform == platform)
        )
        if variant is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, f"No hay variante para {platform}: el original ya cumple")
        lods = {item["level"]: item["key"] for item in variant.lods}
        key = lods.get(lod, variant.glb_key)
        name = f"{asset.slug}-v{v.number}-{platform}-lod{lod}.{_ext(key)}"
    chunks = await anyio.to_thread.run_sync(storage.stream_object, key)
    if chunks is None:
        raise HTTPException(status.HTTP_410_GONE, "El modelo ya no está en el almacenamiento")
    return StreamingResponse(
        chunks,
        media_type=MEDIA_TYPES.get(_ext(key), "application/octet-stream"),
        # El contenido de una versión no cambia nunca: el navegador puede guardarlo una hora
        headers={"Content-Disposition": f'inline; filename="{name}"', "Cache-Control": "private, max-age=3600"},
    )


@router.get("/assets/{asset_ref}/download")
async def download_link(
    asset_ref: str,
    version: int | None = Query(default=None, ge=1),
    platform: Platform | None = None,
    original: bool = Query(default=False, description="El archivo tal como se subió (FBX incluido)"),
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
    storage: Storage = Depends(get_storage),
) -> dict:
    """Enlace firmado de descarga (para la CLI: `gms asset pull`). Con plataforma, su variante si la necesita."""
    asset = await _asset(session, membership.studio_id, asset_ref)
    v = await _version(session, asset, version)
    if original:
        key, size, name, what = v.original_key, v.original_bytes, v.filename, "original"
    else:
        if v.status != "ready" or not v.glb_key:
            raise HTTPException(status.HTTP_409_CONFLICT, "Esta versión aún no está procesada")
        key, size, name, what = v.glb_key, v.glb_bytes, f"{asset.slug}-v{v.number}.{_ext(v.glb_key)}", "glb"
        if platform:
            variant = await session.scalar(
                select(AssetVariant).where(AssetVariant.version_id == v.id, AssetVariant.platform == platform)
            )
            if variant is not None:
                key, size, name, what = (
                    variant.glb_key,
                    variant.glb_bytes,
                    f"{asset.slug}-v{v.number}-{platform}.{_ext(variant.glb_key)}",
                    "variant",
                )
    url = await anyio.to_thread.run_sync(storage.presign_get, key, settings.upload_url_ttl_s, name)
    return {"url": url, "filename": name, "bytes": size, "kind": what, "version": v.number}


# ---------- Edición y revisión ----------


@router.patch("/assets/{asset_ref}", response_model=AssetOut)
async def update_asset(
    asset_ref: str,
    body: AssetUpdate,
    membership: Membership = Depends(require("assets.upload")),
    session: AsyncSession = Depends(get_session),
    storage: Storage = Depends(get_storage),
) -> dict:
    asset = await _asset(session, membership.studio_id, asset_ref)
    changes = body.model_dump(exclude_unset=True)
    for field, value in changes.items():
        setattr(asset, field, value)
    if changes:
        asset.updated_at = datetime.now(UTC)
        await audit.record(
            session,
            studio_id=asset.studio_id,
            actor_id=membership.user_id,
            action="asset.updated",
            resource_type="asset",
            resource_id=asset.id,
            data={"name": asset.name, "fields": sorted(changes)},
        )
    return (await _outs(session, [asset], storage))[0]


# Quién puede llevar un asset a cada estado de revisión
SUBMIT_STATES = {"wip", "review"}


@router.post("/assets/{asset_ref}/reviews", response_model=AssetReviewOut, status_code=status.HTTP_201_CREATED)
async def review_asset(
    asset_ref: str,
    body: AssetReviewIn,
    membership: Membership = Depends(require("assets.comment")),
    session: AsyncSession = Depends(get_session),
) -> AssetReviewOut:
    """Comentar (con un ángulo de cámara si se quiere) y/o cambiar el estado de revisión.

    - Quien sube (artist, developer…) manda a revisión (`review`) o la retira (`wip`).
    - Solo owner y admin aprueban (`approved`) o piden cambios (`changes_requested`, con un comentario).
    """
    if body.body is None and body.to_status is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Escribe un comentario o elige un estado")
    asset = await _asset(session, membership.studio_id, asset_ref, lock=True)
    if asset.current_version == 0 and body.to_status in ("review", "approved"):
        raise HTTPException(status.HTTP_409_CONFLICT, "El asset aún no tiene ninguna versión procesada")
    previous = asset.review_status
    if body.to_status == "in_game":
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "«En el juego» se marca con la build en la que va (POST …/in-game)"
        )
    if body.to_status and body.to_status != previous:
        if body.to_status in ("approved", "changes_requested") and membership.role not in APPROVERS:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Solo owner y admin pueden aprobar o pedir cambios")
        if membership.role not in APPROVERS:
            if membership.role not in UPLOADERS:
                raise HTTPException(status.HTTP_403_FORBIDDEN, "Tu rol solo permite comentar")
            if previous == "approved":
                raise HTTPException(status.HTTP_403_FORBIDDEN, "Un asset aprobado solo lo reabren owner o admin")
            if body.to_status not in SUBMIT_STATES:
                raise HTTPException(status.HTTP_403_FORBIDDEN, "Tu rol no permite ese cambio de estado")
        if body.to_status == "changes_requested" and not body.body:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Explica qué cambios hacen falta")
        asset.review_status = body.to_status
        asset.updated_at = datetime.now(UTC)
    elif body.body is None:
        raise HTTPException(status.HTTP_409_CONFLICT, f"El asset ya está en «{previous}»")
    changed = asset.review_status != previous
    advanced = None
    if changed and asset.review_status == "approved":
        stages = await stages_for(session, asset.studio_id)
        if asset.stage < len(stages) - 1:
            asset.stage += 1
            advanced = (stages[asset.stage - 1], stages[asset.stage])
    review = AssetReview(
        studio_id=asset.studio_id,
        asset_id=asset.id,
        version_number=asset.current_version,
        author_id=membership.user_id,
        body=body.body,
        from_status=previous if changed else None,
        to_status=asset.review_status if changed else None,
        anchor=body.anchor,
        goal=body.goal.model_dump() if body.goal else None,
    )
    session.add(review)
    await session.flush()
    await audit.record(
        session,
        studio_id=asset.studio_id,
        actor_id=membership.user_id,
        action="asset.review_status_changed" if changed else "asset.commented",
        resource_type="asset",
        resource_id=asset.id,
        data={"name": asset.name, "version": asset.current_version}
        | ({"from": previous, "to": asset.review_status} if changed else {})
        | ({"goal": body.goal.model_dump()} if body.goal else {}),
    )
    if advanced:
        await _announce_stage(session, asset, membership.user_id, *advanced)
    await session.refresh(review)
    author = await session.get(User, membership.user_id)
    return AssetReviewOut.model_validate(review).model_copy(
        update={"author_name": author.display_name, "author_avatar": avatars.url(author)}
    )


# ---------- Presupuestos ----------


@router.get("/asset-budgets")
async def get_budgets(
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Presupuestos efectivos por tipo × plataforma (`custom`: el estudio cambió el de serie)."""
    return {
        "kinds": list(ASSET_KINDS),
        "platforms": list(PLATFORMS),
        "budgets": await museum.budgets_for(session, membership.studio_id),
    }


async def _recalculate(session: AsyncSession, studio_id: UUID, kind: str) -> int:
    budgets = await museum.budgets_for(session, studio_id)
    count = 0
    for asset in await session.scalars(select(Asset).where(Asset.studio_id == studio_id, Asset.kind == kind)):
        await museum.refresh_platform_status(session, asset, budgets)
        count += 1
    return count


@router.put("/asset-budgets/{kind}/{platform}")
async def set_budget(
    kind: AssetKind,
    platform: Platform,
    body: AssetBudgetIn,
    membership: Membership = Depends(require("assets.budgets")),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Cambia un presupuesto y recalcula los semáforos de todos los assets de ese tipo."""
    row = await session.get(AssetBudget, (membership.studio_id, kind, platform))
    if row is None:
        row = AssetBudget(studio_id=membership.studio_id, kind=kind, platform=platform, **body.model_dump())
        session.add(row)
    else:
        for field, value in body.model_dump().items():
            setattr(row, field, value)
    row.updated_by = membership.user_id
    row.updated_at = datetime.now(UTC)
    await session.flush()
    recalculated = await _recalculate(session, membership.studio_id, kind)
    await audit.record(
        session,
        studio_id=membership.studio_id,
        actor_id=membership.user_id,
        action="asset_budget.changed",
        resource_type="asset_budget",
        data={"kind": kind, "platform": platform, **body.model_dump()},
    )
    return {"kind": kind, "platform": platform, **body.model_dump(), "custom": True, "recalculated": recalculated}


@router.delete("/asset-budgets/{kind}/{platform}")
async def reset_budget(
    kind: AssetKind,
    platform: Platform,
    membership: Membership = Depends(require("assets.budgets")),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Vuelve al presupuesto de serie."""
    row = await session.get(AssetBudget, (membership.studio_id, kind, platform))
    if row is not None:
        await session.delete(row)
        await session.flush()
        await audit.record(
            session,
            studio_id=membership.studio_id,
            actor_id=membership.user_id,
            action="asset_budget.reset",
            resource_type="asset_budget",
            data={"kind": kind, "platform": platform},
        )
    recalculated = await _recalculate(session, membership.studio_id, kind)
    return {
        "kind": kind,
        "platform": platform,
        **museum.default_budget(kind, platform),
        "custom": False,
        "recalculated": recalculated,
    }


# ---------- Cadena de entrega ----------


async def _announce_stage(session: AsyncSession, asset: Asset, actor_id: UUID, done: str, stage: str) -> None:
    """Al aprobar una fase: crónica (y evento para la web) y correo al responsable de la siguiente."""
    owner_id = (asset.stage_owners or {}).get(str(asset.stage))
    owner = await session.get(User, UUID(str(owner_id))) if owner_id else None
    await audit.record(
        session,
        studio_id=asset.studio_id,
        actor_id=actor_id,
        action="asset.stage_advanced",
        resource_type="asset",
        resource_id=asset.id,
        data={
            "name": asset.name,
            "slug": asset.slug,
            "done": done,
            "stage": stage,
            "index": asset.stage,
            "owner_id": str(owner.id) if owner else None,
            "owner_name": owner.display_name if owner else None,
        },
    )
    # Correo solo a cuentas de verdad (las de la demo son inventadas) y si hay SMTP
    if owner and mailer.enabled() and not owner.email.endswith("@demo.gms"):
        actor = await session.get(User, actor_id)
        studio_name = await session.scalar(text("SELECT name FROM studios WHERE id = :s"), {"s": asset.studio_id})
        try:
            await mailer.send(
                mailer.stage_message(
                    to=owner.email,
                    studio=studio_name or "tu estudio",
                    asset=asset.name,
                    done=done,
                    stage=stage,
                    by=actor.display_name if actor else "Alguien",
                    url=f"{settings.public_url.rstrip('/')}/",
                )
            )
        except Exception:  # noqa: BLE001 - el aviso en la web ya está; el correo es un extra
            log.warning("No se pudo enviar el aviso de fase de %s", asset.slug, exc_info=True)


@router.get("/asset-pipeline")
async def get_pipeline(
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Fases de la cadena de entrega del estudio (las de serie si no las ha cambiado)."""
    return {"stages": await stages_for(session, membership.studio_id), "default": list(DEFAULT_STAGES)}


@router.put("/asset-pipeline")
async def set_pipeline(
    body: AssetPipelineIn,
    membership: Membership = Depends(require("assets.budgets")),
    session: AsyncSession = Depends(get_session),
) -> dict:
    row = await session.get(AssetPipeline, membership.studio_id)
    if row is None:
        session.add(AssetPipeline(studio_id=membership.studio_id, stages=body.stages, updated_by=membership.user_id))
    else:
        row.stages, row.updated_by, row.updated_at = body.stages, membership.user_id, datetime.now(UTC)
    # Un asset en una fase que ya no existe pasa a la última
    await session.execute(
        text("UPDATE assets SET stage = :last WHERE studio_id = :s AND stage > :last"),
        {"last": len(body.stages) - 1, "s": membership.studio_id},
    )
    await audit.record(
        session,
        studio_id=membership.studio_id,
        actor_id=membership.user_id,
        action="asset.pipeline_changed",
        resource_type="studio",
        resource_id=membership.studio_id,
        data={"stages": body.stages},
    )
    return {"stages": body.stages, "default": list(DEFAULT_STAGES)}


@router.patch("/assets/{asset_ref}/stage", response_model=AssetOut)
async def set_stage(
    asset_ref: str,
    body: AssetStageIn,
    membership: Membership = Depends(require("assets.approve")),
    session: AsyncSession = Depends(get_session),
    storage: Storage = Depends(get_storage),
) -> dict:
    """Mover el asset a otra fase o cambiar el responsable de alguna (quién recibe el aviso al llegar a ella)."""
    asset = await _asset(session, membership.studio_id, asset_ref, lock=True)
    stages = await stages_for(session, asset.studio_id)
    data: dict = {"name": asset.name}
    if body.owners is not None:
        owners = dict(asset.stage_owners or {})
        members = set(await session.scalars(select(Membership.user_id).where(Membership.studio_id == asset.studio_id)))
        for key, user_id in body.owners.items():
            if not key.isdigit() or int(key) >= len(stages):
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"No hay fase {key}")
            if user_id is None:
                owners.pop(key, None)
            elif user_id not in members:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "El responsable tiene que ser del equipo")
            else:
                owners[key] = str(user_id)
        asset.stage_owners = owners
        data["owners"] = owners
    if body.stage is not None:
        if body.stage >= len(stages):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"El estudio tiene {len(stages)} fases")
        data |= {"from": stages[min(asset.stage, len(stages) - 1)], "to": stages[body.stage]}
        asset.stage = body.stage
    asset.updated_at = datetime.now(UTC)
    await audit.record(
        session,
        studio_id=asset.studio_id,
        actor_id=membership.user_id,
        action="asset.stage_changed",
        resource_type="asset",
        resource_id=asset.id,
        data=data,
    )
    return (await _outs(session, [asset], storage))[0]


# ---------- Dependencias ----------


@router.post("/assets/{asset_ref}/dependencies", status_code=status.HTTP_201_CREATED)
async def add_dependency(
    asset_ref: str,
    body: AssetDependencyIn,
    membership: Membership = Depends(require("assets.upload")),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """«Este asset bloquea a aquel»: hasta que este avance, el otro espera."""
    asset = await _asset(session, membership.studio_id, asset_ref)
    other = await _asset(session, membership.studio_id, body.blocks)
    if other.id == asset.id:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Un asset no se puede bloquear a sí mismo")
    graph, _ = await _dependency_graph(session, membership.studio_id)
    if asset.id in museum.downstream(other.id, graph):
        raise HTTPException(
            status.HTTP_409_CONFLICT, f"«{other.name}» ya espera a «{asset.name}» por otro lado: sería un círculo"
        )
    if (asset.id, other.id) in {(a, b) for a, bs in graph.items() for b in bs}:
        raise HTTPException(status.HTTP_409_CONFLICT, "Esa dependencia ya existe")
    session.add(
        AssetDependency(
            studio_id=membership.studio_id, asset_id=asset.id, blocks_id=other.id, created_by=membership.user_id
        )
    )
    await session.flush()
    await audit.record(
        session,
        studio_id=membership.studio_id,
        actor_id=membership.user_id,
        action="asset.dependency_added",
        resource_type="asset",
        resource_id=asset.id,
        data={"name": asset.name, "blocks": other.name, "blocks_slug": other.slug},
    )
    return await _dependencies_out(session, asset)


@router.delete("/assets/{asset_ref}/dependencies/{blocks_ref}")
async def remove_dependency(
    asset_ref: str,
    blocks_ref: str,
    membership: Membership = Depends(require("assets.upload")),
    session: AsyncSession = Depends(get_session),
) -> dict:
    asset = await _asset(session, membership.studio_id, asset_ref)
    other = await _asset(session, membership.studio_id, blocks_ref)
    row = await session.get(AssetDependency, (asset.id, other.id))
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Esa dependencia no existe")
    await session.delete(row)
    await audit.record(
        session,
        studio_id=membership.studio_id,
        actor_id=membership.user_id,
        action="asset.dependency_removed",
        resource_type="asset",
        resource_id=asset.id,
        data={"name": asset.name, "blocks": other.name, "blocks_slug": other.slug},
    )
    await session.flush()
    return await _dependencies_out(session, asset)


# ---------- Conjuntos ----------


@router.get("/asset-sets")
async def list_sets(
    game_id: UUID | None = None,
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
    storage: Storage = Depends(get_storage),
) -> list[dict]:
    """Conjuntos con su presupuesto combinado («guerrero + armadura + espada · 41.200 / 45.000 en Switch»)."""
    return await _sets_out(session, membership.studio_id, game_id=game_id, storage=storage)


@router.post("/asset-sets", status_code=status.HTTP_201_CREATED)
async def create_set(
    body: AssetSetIn,
    membership: Membership = Depends(require("assets.upload")),
    session: AsyncSession = Depends(get_session),
    storage: Storage = Depends(get_storage),
) -> dict:
    members = [await _asset(session, membership.studio_id, ref) for ref in dict.fromkeys(body.members)]
    item = AssetSet(
        studio_id=membership.studio_id,
        game_id=body.game_id,
        name=body.name,
        max_triangles=dict(body.max_triangles),
        created_by=membership.user_id,
    )
    session.add(item)
    await session.flush()
    for asset in members:
        session.add(AssetSetMember(studio_id=membership.studio_id, set_id=item.id, asset_id=asset.id))
    await session.flush()
    await audit.record(
        session,
        studio_id=membership.studio_id,
        actor_id=membership.user_id,
        action="asset.set_created",
        resource_type="asset_set",
        resource_id=item.id,
        data={"name": item.name, "members": [a.name for a in members]},
    )
    sets = await _sets_out(session, membership.studio_id, storage=storage)
    return next(s for s in sets if s["id"] == str(item.id))


@router.delete("/asset-sets/{set_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_set(
    set_id: UUID,
    membership: Membership = Depends(require("assets.upload")),
    session: AsyncSession = Depends(get_session),
) -> None:
    item = await session.scalar(
        select(AssetSet).where(AssetSet.id == set_id, AssetSet.studio_id == membership.studio_id)
    )
    if item is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Conjunto no encontrado")
    await session.execute(text("DELETE FROM asset_set_members WHERE set_id = :id"), {"id": item.id})
    await session.delete(item)
    await audit.record(
        session,
        studio_id=membership.studio_id,
        actor_id=membership.user_id,
        action="asset.set_deleted",
        resource_type="asset_set",
        resource_id=set_id,
        data={"name": item.name},
    )


# ---------- En el juego y arena de LiveOps ----------


@router.post("/assets/{asset_ref}/in-game", response_model=AssetOut)
async def mark_in_game(
    asset_ref: str,
    body: AssetInGameIn,
    membership: Membership = Depends(require("assets.approve")),
    session: AsyncSession = Depends(get_session),
    storage: Storage = Depends(get_storage),
) -> dict:
    """«En el juego»: el asset aprobado va en esta build (subida) de su juego."""
    asset = await _asset(session, membership.studio_id, asset_ref, lock=True)
    if asset.review_status not in ("approved", "in_game"):
        raise HTTPException(status.HTTP_409_CONFLICT, "Solo un asset aprobado puede ir en una build")
    build = await session.scalar(
        select(Build).where(Build.id == body.build_id, Build.studio_id == membership.studio_id)
    )
    if build is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Build no encontrada")
    if asset.game_id and build.game_id != asset.game_id:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "La build es de otro juego")
    if build.status != "uploaded":
        raise HTTPException(status.HTTP_409_CONFLICT, "La build no está subida y verificada")
    asset.review_status, asset.in_game_build_id, asset.updated_at = "in_game", build.id, datetime.now(UTC)
    await audit.record(
        session,
        studio_id=asset.studio_id,
        actor_id=membership.user_id,
        action="asset.in_game",
        resource_type="asset",
        resource_id=asset.id,
        data={"name": asset.name, "version": asset.current_version, "build": build.number, "platform": build.platform},
    )
    return (await _outs(session, [asset], storage))[0]


@router.post("/assets/{asset_ref}/arena", response_model=AssetOut)
async def send_to_arena(
    asset_ref: str,
    membership: Membership = Depends(require("liveops.change")),
    session: AsyncSession = Depends(get_session),
    storage: Storage = Depends(get_storage),
) -> dict:
    """«Usar en la arena de LiveOps»: la versión actual aparece en la arena de pruebas en vivo (pantalla 3)."""
    asset = await _asset(session, membership.studio_id, asset_ref, lock=True)
    if asset.current_version == 0:
        raise HTTPException(status.HTTP_409_CONFLICT, "El asset aún no tiene ninguna versión procesada")
    asset.arena_at, asset.arena_by, asset.updated_at = datetime.now(UTC), membership.user_id, datetime.now(UTC)
    await audit.record(
        session,
        studio_id=asset.studio_id,
        actor_id=membership.user_id,
        action="asset.sent_to_arena",
        resource_type="asset",
        resource_id=asset.id,
        data={"name": asset.name, "version": asset.current_version},
    )
    return (await _outs(session, [asset], storage))[0]


@router.delete("/assets/{asset_ref}/arena", response_model=AssetOut)
async def remove_from_arena(
    asset_ref: str,
    membership: Membership = Depends(require("liveops.change")),
    session: AsyncSession = Depends(get_session),
    storage: Storage = Depends(get_storage),
) -> dict:
    asset = await _asset(session, membership.studio_id, asset_ref, lock=True)
    if asset.arena_at is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "El asset no está en la arena")
    asset.arena_at = asset.arena_by = None
    asset.updated_at = datetime.now(UTC)
    await audit.record(
        session,
        studio_id=asset.studio_id,
        actor_id=membership.user_id,
        action="asset.removed_from_arena",
        resource_type="asset",
        resource_id=asset.id,
        data={"name": asset.name},
    )
    return (await _outs(session, [asset], storage))[0]
