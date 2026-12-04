"""Worker de IA: un proceso con tres tareas.

    docker compose up worker-ai          (o: python -m app.workers.main)

- Transcripción de notas de voz de los bugs (Whisper), ver `transcribe.py`.
- Museo de assets: cola de versiones subidas, motor Node, CLIP y semáforos, ver `assets.py`.
- Servicio interno de embeddings en :8083 (`POST /embed/text`): la API lo usa para la búsqueda en lenguaje
  natural. Solo se ve dentro de la red de Docker.

Los modelos se cargan una vez y se comparten: CLIP lo usan tanto la cola de assets como la búsqueda.
"""

import asyncio
import logging
import signal

import anyio
import uvicorn
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from app import tracing
from app.config import settings
from app.workers import assets, transcribe
from app.workers.clip import Clip, Embedder

log = logging.getLogger("gms.worker")


class EmbedRequest(BaseModel):
    text: str = Field(min_length=1, max_length=500)


def embed_app(state: dict) -> FastAPI:
    # Sin la telemetría nativa de FastAPI 0.16x: con OpenTelemetry 1.46 falla en cada petición (ver app/main.py)
    app = FastAPI(
        title="GMS · worker de IA",
        docs_url=None,
        redoc_url=None,
        telemetry={"tracing": False, "metrics": False, "logs": False, "operation_spans": False},
    )

    @app.get("/health")
    async def health() -> dict:
        return {"ok": True, "clip": state.get("embedder") is not None}

    @app.post("/embed/text")
    async def embed_text(body: EmbedRequest) -> dict:
        embedder: Embedder | None = state.get("embedder")
        if embedder is None:
            raise HTTPException(503, "CLIP todavía se está cargando")
        return {"vector": await anyio.to_thread.run_sync(embedder.text, body.text)}

    return app


async def load_clip() -> Embedder | None:
    try:
        return await anyio.to_thread.run_sync(Clip, settings.clip_cache)
    except Exception:  # noqa: BLE001 - sin CLIP los assets se procesan igual (sin búsqueda semántica)
        log.warning("No se pudo cargar CLIP: los assets se procesarán sin búsqueda semántica", exc_info=True)
        return None


async def run(stop: asyncio.Event) -> None:
    state: dict = {}
    server = uvicorn.Server(uvicorn.Config(embed_app(state), host="0.0.0.0", port=8083, log_level="warning"))
    server_task = asyncio.create_task(server.serve())
    state["embedder"] = await load_clip()
    log.info("CLIP %s", "listo" if state["embedder"] else "no disponible")
    await asyncio.gather(
        transcribe.run(stop),
        assets.run(stop, state["embedder"]),
    )
    server.should_exit = True
    await server_task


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
