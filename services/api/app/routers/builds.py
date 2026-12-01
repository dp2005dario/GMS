"""Subida de builds en dos pasos.

1. `POST /builds` registra la build y devuelve una URL firmada (15 min) para subir el archivo.
2. El cliente sube el archivo directamente al almacenamiento con un PUT a esa URL.
3. `POST /builds/{id}/complete` comprueba que el archivo llegó con el tamaño declarado.
"""

from datetime import UTC, datetime
from uuid import UUID

import anyio
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import audit
from app.auth import require_role, studio_member
from app.config import settings
from app.db import get_session
from app.ids import uuid7
from app.models import Build, Game, Membership
from app.schemas import BuildCreate, BuildOut, BuildUploadTicket
from app.storage import Storage, get_storage

router = APIRouter(prefix="/v1/studios/{studio_id}/games/{game_id}/builds", tags=["Builds"])

UPLOADERS = ("owner", "admin", "developer")


async def _game(session: AsyncSession, studio_id: UUID, game_id: UUID, *, lock: bool = False) -> Game:
    query = select(Game).where(Game.id == game_id, Game.studio_id == studio_id)
    if lock:
        query = query.with_for_update()
    game = await session.scalar(query)
    if game is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Juego no encontrado")
    return game


async def _build(session: AsyncSession, game_id: UUID, build_id: UUID) -> Build:
    build = await session.scalar(select(Build).where(Build.id == build_id, Build.game_id == game_id))
    if build is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Build no encontrada")
    return build


@router.post("", response_model=BuildUploadTicket, status_code=status.HTTP_201_CREATED)
async def register_build(
    game_id: UUID,
    body: BuildCreate,
    membership: Membership = Depends(require_role(*UPLOADERS)),
    session: AsyncSession = Depends(get_session),
    storage: Storage = Depends(get_storage),
) -> dict:
    # Bloquear el juego garantiza números de build correlativos aunque suban dos a la vez.
    game = await _game(session, membership.studio_id, game_id, lock=True)
    if game.archived_at is not None:
        raise HTTPException(
            status.HTTP_409_CONFLICT, f"{game.name} está archivado: restáuralo para subir builds"
        )
    if body.platform not in {p.platform for p in game.platforms}:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, f"{game.name} no está configurado para {body.platform}"
        )
    number = (await session.scalar(select(func.max(Build.number)).where(Build.game_id == game.id)) or 0) + 1
    build_id = uuid7()
    key = f"studios/{game.studio_id}/games/{game.id}/builds/{number}/{body.platform}-{build_id}.bin"
    build = Build(
        id=build_id,
        studio_id=game.studio_id,
        game_id=game.id,
        number=number,
        platform=body.platform,
        version=body.version,
        commit_sha=body.commit_sha,
        branch=body.branch,
        status="pending_upload",
        object_key=key,
        size_bytes=body.size_bytes,
        sha256=body.sha256,
        created_by=membership.user_id,
    )
    session.add(build)
    await session.flush()
    await audit.record(
        session,
        studio_id=game.studio_id,
        actor_id=membership.user_id,
        action="build.registered",
        resource_type="build",
        resource_id=build.id,
        data={"game": game.slug, "number": number, "platform": body.platform, "sha256": body.sha256},
    )
    await session.refresh(build)
    ttl = settings.upload_url_ttl_s
    url = await anyio.to_thread.run_sync(storage.presign_put, key, ttl)
    return {"build": build, "upload_url": url, "method": "PUT", "expires_in": ttl}


@router.post("/{build_id}/complete", response_model=BuildOut)
async def complete_upload(
    game_id: UUID,
    build_id: UUID,
    membership: Membership = Depends(require_role(*UPLOADERS)),
    session: AsyncSession = Depends(get_session),
    storage: Storage = Depends(get_storage),
) -> Build:
    build = await _build(session, game_id, build_id)
    if build.status != "pending_upload":
        raise HTTPException(status.HTTP_409_CONFLICT, f"La build ya está en estado «{build.status}»")
    size = await anyio.to_thread.run_sync(storage.object_size, build.object_key)
    if size is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Todavía no se ha recibido el archivo")
    if size != build.size_bytes:
        build.status = "failed"
        action, data = "build.rejected", {"expected_bytes": build.size_bytes, "received_bytes": size}
    else:
        build.status = "uploaded"
        build.uploaded_at = datetime.now(UTC)
        action, data = "build.uploaded", {"number": build.number, "size_bytes": size}
    await audit.record(
        session,
        studio_id=build.studio_id,
        actor_id=membership.user_id,
        action=action,
        resource_type="build",
        resource_id=build.id,
        data=data,
    )
    if build.status == "failed":
        # Se guarda el fallo (y su entrada en la crónica) antes de avisar al cliente.
        await session.commit()
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            f"El archivo pesa {size} bytes y se declararon {build.size_bytes}",
        )
    return build


@router.get("", response_model=list[BuildOut])
async def list_builds(
    game_id: UUID,
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
    limit: int = 50,
) -> list[Build]:
    await _game(session, membership.studio_id, game_id)
    result = await session.scalars(
        select(Build)
        .where(Build.game_id == game_id)
        .order_by(Build.number.desc())
        .limit(min(max(limit, 1), 200))
    )
    return list(result)


@router.get("/{build_id}", response_model=BuildOut)
async def get_build(
    game_id: UUID,
    build_id: UUID,
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
    storage: Storage = Depends(get_storage),
) -> BuildOut:
    build = await _build(session, game_id, build_id)
    out = BuildOut.model_validate(build)
    if build.status == "uploaded":
        filename = f"build-{build.number}-{build.platform}.bin"
        url = await anyio.to_thread.run_sync(storage.presign_get, build.object_key, 600, filename)
        out = out.model_copy(update={"download_url": url})
    return out
