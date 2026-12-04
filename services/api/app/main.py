import asyncio
import logging
from contextlib import asynccontextmanager

import anyio
from fastapi import FastAPI, Response

from app import demo, events, health, storage, tracing
from app.config import settings
from app.routers import (
    access,
    assets,
    builds,
    demo_router,
    deploys,
    games,
    liveops,
    oversight,
    profile,
    qa,
    runtime,
    studios,
    team,
    telemetry,
)

log = logging.getLogger("gms")
tracing.setup("gms-api")


async def rollout_controller(stop: asyncio.Event) -> None:
    """Revisa los lanzamientos en curso cada pocos segundos: avanza, completa o revierte."""
    from app.deploys import tick
    from app.routers.telemetry import get_redis
    from app.workers.transcribe import _sessionmaker

    while not stop.is_set():
        try:
            await tick(_sessionmaker(), get_redis())
        except Exception:  # noqa: BLE001
            log.warning("Controlador de despliegues: reintento", exc_info=True)
        try:
            await asyncio.wait_for(stop.wait(), timeout=settings.rollout_check_seconds)
        except TimeoutError:
            pass


@asynccontextmanager
async def lifespan(_: FastAPI):
    try:
        await anyio.to_thread.run_sync(storage.get_storage().ensure_bucket)
    except Exception:  # noqa: BLE001 - la API arranca igual; /health avisará del almacenamiento
        log.warning("No se pudo preparar el bucket de almacenamiento", exc_info=True)
    stop = asyncio.Event()
    tasks = []
    if settings.events_publisher:
        tasks.append(asyncio.create_task(events.run_publisher(stop)))
    if settings.demo_enabled:
        tasks.append(asyncio.create_task(demo.run(stop)))
    if settings.rollout_controller:
        tasks.append(asyncio.create_task(rollout_controller(stop)))
        # Con el controlador: los pases de freelance caducados traspasan sus entregas
        tasks.append(asyncio.create_task(access.run_pass_expiry(stop)))
    yield
    stop.set()
    await asyncio.gather(*tasks)


app = FastAPI(
    lifespan=lifespan,
    # Las trazas las pone opentelemetry-instrumentation-fastapi (app/tracing.py, ADR 0011). La telemetría nativa de
    # FastAPI (0.16x) duplicaría los tramos y, con OpenTelemetry 1.46, falla en cada petición (llama a get_logger con
    # argumentos posicionales que ya no admite).
    telemetry={"tracing": False, "metrics": False, "logs": False, "operation_spans": False},
    title="GMS API",
    description=(
        "Game Management System architected for Pipeline Integration of Upcoming Titles.\n\n"
        "Pulsa **Authorize** para iniciar sesión o crear una cuenta."
    ),
    version="0.11.0",
    swagger_ui_init_oauth={
        "clientId": settings.oidc_client_id,
        "usePkceWithAuthorizationCodeGrant": True,
        "scopes": "openid email profile",
    },
)
tracing.instrument_app(app)


class TraceIdHeader:
    """Devuelve `X-Trace-Id` en cada respuesta: con él se encuentra la petición en Jaeger."""

    def __init__(self, inner) -> None:
        self.inner = inner

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            return await self.inner(scope, receive, send)

        async def send_with_trace(message) -> None:
            if message["type"] == "http.response.start" and (trace_id := tracing.trace_id()):
                message.setdefault("headers", []).append((b"x-trace-id", trace_id.encode()))
            await send(message)

        await self.inner(scope, receive, send_with_trace)


app.add_middleware(TraceIdHeader)
app.include_router(studios.router)
app.include_router(games.router)
app.include_router(builds.router)
app.include_router(liveops.router)
app.include_router(qa.router)
app.include_router(deploys.router)
app.include_router(telemetry.router)
app.include_router(runtime.router)
app.include_router(assets.router)
app.include_router(team.router)
app.include_router(access.router)
app.include_router(oversight.router)
app.include_router(profile.router)
app.include_router(demo_router.router)


@app.get("/health", tags=["Sistema"])
async def get_health(response: Response) -> dict:
    result = await health.run_checks()
    if not result["ok"]:
        response.status_code = 503
    return result


@app.get("/v1/config", tags=["Sistema"])
async def public_config() -> dict:
    """Lo que necesita un cliente (CLI, web) para iniciar sesión contra este servidor."""
    return {
        "oidc_issuer": settings.oidc_issuer,
        "cli_client_id": "gms-cli",
        "web_client_id": settings.oidc_client_id,
    }
