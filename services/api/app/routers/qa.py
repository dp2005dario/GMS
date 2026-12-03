"""QA: los reportes de bugs que llegan desde los juegos.

Cada reporte trae la repetición exacta de los últimos segundos de partida. La web la reproduce
fotograma a fotograma y comprueba con un hash que llega al mismo estado que vio el jugador.
"""

from datetime import UTC, datetime
from uuid import UUID

import anyio
from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app import audit
from app.auth import require_role, studio_member
from app.config import settings
from app.db import get_session
from app.models import BugReport, Environment, Game, Membership
from app.schemas import BugReportOut, BugReportUpdate, ReportStatus
from app.storage import Storage, get_storage

router = APIRouter(prefix="/v1/studios/{studio_id}/games/{game_id}/reports", tags=["QA"])

TRIAGERS = ("owner", "admin", "developer", "qa")


async def _report(session: AsyncSession, studio_id: UUID, game_id: UUID, number: int) -> BugReport:
    report = await session.scalar(
        select(BugReport).where(
            BugReport.studio_id == studio_id, BugReport.game_id == game_id, BugReport.number == number
        )
    )
    if report is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"No existe el reporte #{number}")
    return report


async def _out(session: AsyncSession, report: BugReport, storage: Storage | None = None) -> dict:
    environment = await session.get(Environment, report.environment_id)
    out = BugReportOut.model_validate(report).model_dump()
    out["environment"] = environment.name if environment else ""
    if report.voice_seconds is not None:
        out["voice_seconds"] = round(report.voice_seconds, 1)
    if storage and report.screenshot_key:
        out["screenshot_url"] = await anyio.to_thread.run_sync(
            storage.presign_get, report.screenshot_key, settings.upload_url_ttl_s, f"bug-{report.number}.jpg"
        )
    if storage and report.voice_key:
        out["voice_url"] = await anyio.to_thread.run_sync(
            storage.presign_get, report.voice_key, settings.upload_url_ttl_s, f"bug-{report.number}-voz"
        )
    return out


@router.get("", response_model=list[BugReportOut])
async def list_reports(
    game_id: UUID,
    report_status: ReportStatus | None = Query(default=None, alias="status"),
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
) -> list[dict]:
    game = await session.scalar(select(Game).where(Game.id == game_id, Game.studio_id == membership.studio_id))
    if game is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Juego no encontrado")
    query = select(BugReport).where(BugReport.game_id == game.id)
    if report_status:
        query = query.where(BugReport.status == report_status)
    reports = await session.scalars(query.order_by(BugReport.number.desc()).limit(200))
    return [await _out(session, r) for r in reports]


@router.get("/{number}", response_model=BugReportOut)
async def get_report(
    game_id: UUID,
    number: int,
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
    storage: Storage = Depends(get_storage),
) -> dict:
    return await _out(session, await _report(session, membership.studio_id, game_id, number), storage)


@router.get("/{number}/replay", response_class=Response)
async def get_replay(
    game_id: UUID,
    number: int,
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
    storage: Storage = Depends(get_storage),
) -> Response:
    """La repetición (JSON). Pasa por la API para no depender de CORS en el almacenamiento."""
    report = await _report(session, membership.studio_id, game_id, number)
    content = await anyio.to_thread.run_sync(storage.get_object, report.replay_key)
    if content is None:
        raise HTTPException(status.HTTP_410_GONE, "La repetición ya no está en el almacenamiento")
    return Response(
        content,
        media_type="application/json",
        headers={"Content-Disposition": f'inline; filename="bug-{number}.replay.json"', "Cache-Control": "private"},
    )


@router.patch("/{number}", response_model=BugReportOut)
async def update_report(
    game_id: UUID,
    number: int,
    body: BugReportUpdate,
    membership: Membership = Depends(require_role(*TRIAGERS)),
    session: AsyncSession = Depends(get_session),
) -> dict:
    report = await _report(session, membership.studio_id, game_id, number)
    if report.status != body.status:
        previous = report.status
        report.status = body.status
        report.closed_at = None if body.status == "open" else datetime.now(UTC)
        report.closed_by = None if body.status == "open" else membership.user_id
        await session.flush()
        await audit.record(
            session,
            studio_id=membership.studio_id,
            actor_id=membership.user_id,
            action="bug.status_changed",
            resource_type="bug_report",
            resource_id=report.id,
            data={"game_id": str(game_id), "number": number, "from": previous, "to": body.status},
        )
    return await _out(session, report)
