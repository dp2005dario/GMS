"""Worker de IA: transcribe las notas de voz de los reportes de bugs con Whisper.

    docker compose up worker-ai          (o: python -m app.workers.transcribe)

La cola es la propia tabla: el worker toma el reporte pendiente más antiguo con
`FOR UPDATE SKIP LOCKED`, así varios workers pueden trabajar a la vez sin pisarse y ningún
trabajo se pierde aunque el worker se caiga (el reporte sigue «pending» y se reintenta).
El modelo corre en local (faster-whisper / CTranslate2): no se envía la voz a ningún servicio externo.
"""

import asyncio
import logging
import signal
import tempfile
from dataclasses import dataclass
from functools import lru_cache
from typing import Protocol

import anyio
from opentelemetry import trace
from opentelemetry.trace import StatusCode
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app import audit, tracing
from app.config import settings
from app.db import sa_url, set_context
from app.models import BugReport
from app.storage import Storage, get_storage

log = logging.getLogger("gms.worker.transcribe")
MAX_ATTEMPT_ERRORS = 3
# Pista para Whisper: vocabulario típico de un reporte de bugs de videojuegos
PROMPT = "Reporte de un bug en un videojuego: jefe, oleada, colisión, FPS, textura, nivel, personaje, curva, turbo."


@dataclass
class Transcript:
    text: str
    language: str


class Transcriber(Protocol):
    def transcribe(self, path: str) -> Transcript: ...


class Whisper:
    def __init__(self, model: str, cache: str | None = None) -> None:
        from faster_whisper import WhisperModel  # dependencia opcional: pip install -e ".[ai]"

        log.info("Cargando Whisper «%s» (la primera vez se descarga)", model)
        self.model = WhisperModel(model, device="cpu", compute_type="int8", download_root=cache)

    def transcribe(self, path: str) -> Transcript:
        segments, info = self.model.transcribe(path, vad_filter=True, initial_prompt=PROMPT, beam_size=5)
        text_out = " ".join(s.text.strip() for s in segments).strip()
        return Transcript(text=text_out[:4000], language=info.language)


@lru_cache
def _sessionmaker() -> async_sessionmaker[AsyncSession]:
    # Conexión de sistema: el worker atiende a todos los estudios
    return async_sessionmaker(create_async_engine(sa_url(settings.database_url), poolclass=NullPool))


async def process_one(transcriber: Transcriber, storage: Storage, maker=None) -> bool:
    """Transcribe un reporte pendiente. Devuelve False si no había ninguno."""
    maker = maker or _sessionmaker()
    async with maker() as session, session.begin():
        report = await session.scalar(
            select(BugReport)
            .where(BugReport.transcript_status == "pending")
            .order_by(BugReport.created_at)
            .limit(1)
            .with_for_update(skip_locked=True)
        )
        if report is None:
            return False
        with tracing.tracer.start_as_current_span(
            "transcribir nota de voz",
            attributes={"gms.studio_id": str(report.studio_id), "gms.bug_report_id": str(report.id)},
        ) as span:
            await _transcribe(session, report, transcriber, storage)
            span.set_attribute("gms.transcript.status", report.transcript_status)
            span.set_attribute("gms.transcript.language", report.transcript_lang or "")
    return True


async def _transcribe(session: AsyncSession, report: BugReport, transcriber: Transcriber, storage: Storage) -> None:
    await set_context(session, studio_id=report.studio_id)
    try:
        audio = await anyio.to_thread.run_sync(storage.get_object, report.voice_key)
        if not audio:
            raise ValueError("la nota de voz ya no está en el almacenamiento")
        with tempfile.NamedTemporaryFile(suffix=".audio") as f:
            f.write(audio)
            f.flush()
            with tracing.tracer.start_as_current_span("whisper", attributes={"gms.audio.bytes": len(audio)}):
                result = await anyio.to_thread.run_sync(transcriber.transcribe, f.name)
        report.transcript = result.text or "(sin voz reconocible)"
        report.transcript_lang = result.language[:8]
        report.transcript_status = "done"
    except Exception as exc:  # noqa: BLE001 - un audio corrupto no debe parar el worker
        log.warning("No se pudo transcribir el reporte %s: %s", report.id, exc)
        span = trace.get_current_span()
        span.record_exception(exc)
        span.set_status(StatusCode.ERROR, "no se pudo transcribir")
        report.transcript_status = "failed"
    await session.flush()
    await audit.record(
        session,
        studio_id=report.studio_id,
        actor_id=None,
        action="bug.transcribed" if report.transcript_status == "done" else "bug.transcription_failed",
        resource_type="bug_report",
        resource_id=report.id,
        data={"game_id": str(report.game_id), "number": report.number, "language": report.transcript_lang},
    )


async def run(stop: asyncio.Event, transcriber: Transcriber | None = None) -> None:
    transcriber = transcriber or Whisper(settings.whisper_model, settings.whisper_cache)
    storage = get_storage()
    log.info("Worker de transcripción listo")
    while not stop.is_set():
        try:
            if await process_one(transcriber, storage):
                continue
        except Exception:  # noqa: BLE001
            log.warning("Worker de transcripción: reintento en 5 s", exc_info=True)
            await asyncio.sleep(5)
        try:
            await asyncio.wait_for(stop.wait(), timeout=2)
        except TimeoutError:
            pass


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    tracing.setup("gms-worker-ai")
    stop = asyncio.Event()

    async def go() -> None:
        loop = asyncio.get_running_loop()
        for sig in (signal.SIGINT, signal.SIGTERM):
            loop.add_signal_handler(sig, stop.set)
        await run(stop)

    asyncio.run(go())


if __name__ == "__main__":
    main()
