"""API que usan los juegos (con su clave de entorno, no con una cuenta de persona)."""

import base64
import binascii
import json
from datetime import UTC, datetime, timedelta
from uuid import UUID

import anyio
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import audit, deploys, liveops
from app.db import get_session, set_context
from app.ids import uuid7
from app.models import ApiKey, BugReport, Build, ConfigParameter, ConfigVersion, Environment, Game, Release, Rollout
from app.routers.liveops import hash_key
from app.schemas import BugReportCreated, BugReportIn, RuntimeConfig
from app.storage import Storage, get_storage

REPORTS_PER_HOUR = 30  # por entorno: una clave filtrada no puede llenar el almacenamiento
MAX_REPLAY_BYTES = 3 * 1024**2

router = APIRouter(prefix="/v1/runtime", tags=["Runtime (juegos)"])


async def game_key(
    x_gms_key: str | None = Header(default=None, description="Clave del entorno: gms_<entorno>_…"),
    session: AsyncSession = Depends(get_session),
) -> ApiKey:
    invalid = HTTPException(status.HTTP_401_UNAUTHORIZED, "Clave de juego no válida o revocada")
    if not x_gms_key:
        raise invalid
    parts = x_gms_key.split("_", 3)
    if len(parts) != 4 or parts[0] != "gms":
        raise invalid
    try:
        studio_id = UUID(hex=parts[2])
    except ValueError:
        raise invalid from None
    await set_context(session, studio_id=studio_id)
    api_key = await session.scalar(select(ApiKey).where(ApiKey.key_hash == hash_key(x_gms_key)))
    if api_key is None or api_key.revoked_at is not None:
        raise invalid
    now = datetime.now(UTC)
    if api_key.last_used_at is None or now - api_key.last_used_at > timedelta(minutes=1):
        api_key.last_used_at = now  # sin escribir en cada petición: como mucho una vez por minuto
    return api_key


@router.get("/config", response_model=RuntimeConfig)
async def runtime_config(
    request: Request,
    response: Response,
    api_key: ApiKey = Depends(game_key),
    session: AsyncSession = Depends(get_session),
):
    """Configuración en vivo del entorno. Con `If-None-Match` devuelve 304 si no ha cambiado,
    así el juego puede preguntar cada pocos segundos sin gastar casi nada."""
    environment = await session.get(Environment, api_key.environment_id)
    game = await session.get(Game, api_key.game_id)
    parameters = list(
        await session.scalars(
            select(ConfigParameter).where(ConfigParameter.game_id == game.id).order_by(ConfigParameter.position)
        )
    )
    active = await session.scalar(
        select(ConfigVersion).where(ConfigVersion.environment_id == environment.id, ConfigVersion.status == "active")
    )
    version = active.number if active else 0
    etag = f'"{environment.id.hex[:8]}-{version}-{len(parameters)}"'
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers={"ETag": etag})
    response.headers["ETag"] = etag
    response.headers["Cache-Control"] = "no-cache"
    return {
        "game": game.slug,
        "environment": environment.name,
        "version": version,
        "values": liveops.effective_values(parameters, active.values if active else None),
    }


@router.get("/release")
async def runtime_release(
    platform: str = Query(min_length=2, max_length=20, examples=["web"]),
    player: str = Query(min_length=1, max_length=64, description="Identificador estable del jugador o dispositivo"),
    api_key: ApiKey = Depends(game_key),
    session: AsyncSession = Depends(get_session),
    storage: Storage = Depends(get_storage),
) -> dict:
    """Qué versión debe jugar este jugador: la estable o, si le toca por su cubo, la del lanzamiento en curso."""
    rollout = await session.scalar(
        select(Rollout).where(
            Rollout.environment_id == api_key.environment_id,
            Rollout.platform == platform,
            Rollout.status.in_(("running", "paused")),
        )
    )
    release = await session.get(Release, (api_key.environment_id, platform))
    channel, build_id = "stable", release.build_id if release else None
    if rollout and deploys.in_canary(rollout.id, rollout.percent, player):
        channel, build_id = "canary", rollout.build_id
    if build_id is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"Aún no hay ninguna versión publicada para {platform}")
    build = await session.get(Build, build_id)
    url = await anyio.to_thread.run_sync(
        storage.presign_get, build.object_key, 3600, f"{platform}-{build.version or build.number}"
    )
    return {
        "platform": platform,
        "channel": channel,
        "build_number": build.number,
        "version": build.version,
        "telemetry_version": deploys.telemetry_version(build),
        "download_url": url,
        "sha256": build.sha256,
    }


@router.post("/reports", response_model=BugReportCreated, status_code=status.HTTP_201_CREATED)
async def report_bug(
    body: BugReportIn,
    api_key: ApiKey = Depends(game_key),
    session: AsyncSession = Depends(get_session),
    storage: Storage = Depends(get_storage),
) -> dict:
    """Reporte de bug desde el juego: título, gravedad, la **repetición exacta** de los últimos segundos
    y una captura de pantalla. El estudio lo ve al instante en la pestaña QA."""
    replay = body.replay
    if not isinstance(replay.get("finalHash"), str) or not isinstance(replay.get("endFrame"), int):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "La repetición no tiene el formato esperado")
    replay_bytes = json.dumps(replay, separators=(",", ":")).encode()
    if len(replay_bytes) > MAX_REPLAY_BYTES:
        raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, "La repetición supera 3 MB")
    screenshot = None
    if body.screenshot:
        try:
            screenshot = base64.b64decode(body.screenshot.split(",")[-1], validate=True)
        except (binascii.Error, ValueError):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Captura no válida") from None
        if not (screenshot.startswith(b"\xff\xd8") or screenshot.startswith(b"\x89PNG")):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "La captura debe ser JPEG o PNG")

    voice = None
    if body.voice:
        try:
            voice = base64.b64decode(body.voice.split(",")[-1], validate=True)
        except (binascii.Error, ValueError):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Nota de voz no válida") from None
        if audio_type(voice) is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "La nota de voz debe ser WebM, Ogg, MP4 o WAV")

    recent = await session.scalar(
        select(func.count())
        .select_from(BugReport)
        .where(
            BugReport.environment_id == api_key.environment_id,
            BugReport.created_at > datetime.now(UTC) - timedelta(hours=1),
        )
    )
    if recent >= REPORTS_PER_HOUR:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Demasiados reportes en la última hora")

    # Bloquear el juego garantiza números de reporte correlativos aunque lleguen dos a la vez
    game = await session.scalar(select(Game).where(Game.id == api_key.game_id).with_for_update())
    environment = await session.get(Environment, api_key.environment_id)
    number = (await session.scalar(select(func.max(BugReport.number)).where(BugReport.game_id == game.id)) or 0) + 1
    report_id = uuid7()
    prefix = f"studios/{game.studio_id}/games/{game.id}/reports/{number}-{report_id}"
    await anyio.to_thread.run_sync(storage.put_object, f"{prefix}/replay.json", replay_bytes, "application/json")
    if screenshot:
        kind = "image/png" if screenshot.startswith(b"\x89PNG") else "image/jpeg"
        await anyio.to_thread.run_sync(storage.put_object, f"{prefix}/screenshot", screenshot, kind)
    if voice:
        await anyio.to_thread.run_sync(storage.put_object, f"{prefix}/voice", voice, audio_type(voice))
    report = BugReport(
        id=report_id,
        studio_id=game.studio_id,
        game_id=game.id,
        environment_id=environment.id,
        number=number,
        title=body.title.strip(),
        description=(body.description or "").strip() or None,
        severity=body.severity,
        reporter=body.reporter,
        config_version=body.config_version,
        game_kind=str(replay.get("game"))[:20] if replay.get("game") else None,
        frames=max(0, int(replay["endFrame"]) - int(replay.get("startFrame", 0))),
        replay_key=f"{prefix}/replay.json",
        replay_hash=str(replay["finalHash"])[:16],
        screenshot_key=f"{prefix}/screenshot" if screenshot else None,
        client={k: v for k, v in list(body.client.items())[:12] if isinstance(v, str | int | float | bool)},
        voice_key=f"{prefix}/voice" if voice else None,
        voice_seconds=body.voice_seconds,
        # El worker de IA (Whisper) recoge los pendientes y los transcribe
        transcript_status="pending" if voice else "none",
    )
    session.add(report)
    await session.flush()
    await audit.record(
        session,
        studio_id=game.studio_id,
        actor_id=None,
        action="bug.reported",
        resource_type="bug_report",
        resource_id=report.id,
        data={
            "game_id": str(game.id),
            "number": number,
            "title": report.title,
            "severity": report.severity,
            "env": environment.name,
            "reporter": report.reporter,
            "voice": bool(voice),
        },
    )
    return {"id": report.id, "number": number}


def audio_type(data: bytes) -> str | None:
    """Reconoce el formato por sus primeros bytes (no por lo que diga el cliente)."""
    if data.startswith(b"\x1aE\xdf\xa3"):
        return "audio/webm"
    if data.startswith(b"OggS"):
        return "audio/ogg"
    if data[4:8] == b"ftyp":
        return "audio/mp4"
    if data.startswith(b"RIFF") and data[8:12] == b"WAVE":
        return "audio/wav"
    return None
