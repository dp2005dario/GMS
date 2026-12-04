"""Trazas distribuidas con OpenTelemetry (se ven en Jaeger: http://localhost:16686).

Una petición entra por Caddy, que abre la traza y la pasa con la cabecera `traceparent` (W3C).
Aquí la API la continúa: cada consulta a PostgreSQL, a Redis y a S3 aparece como un tramo hijo.
Los eventos guardan la traza en la outbox, así el publicador (que los envía a Redis segundos
después) sigue colgando de la petición que los creó.

Si no hay `OTEL_EXPORTER_OTLP_ENDPOINT` (tests, desarrollo sin Jaeger) no se configura nada:
la API de OpenTelemetry sin SDK no hace nada y cuesta casi cero.
"""

import logging
import os
from collections.abc import Sequence

from opentelemetry import context, propagate, trace
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.sdk.trace.sampling import (
    ALWAYS_OFF,
    ParentBased,
    Sampler,
    SamplingResult,
    TraceIdRatioBased,
)
from opentelemetry.trace import Link, SpanKind
from opentelemetry.util.types import Attributes

log = logging.getLogger("gms.tracing")
tracer = trace.get_tracer("gms")
# Rutas que no se trazan: el flujo de eventos en directo (SSE) dura horas y sería un tramo eterno
EXCLUDED_URLS = r"/studios/[0-9a-f-]+/events"
enabled = False


class SkipOrphanClients(Sampler):
    """Descarta los tramos de cliente (consultas, comandos de Redis…) que no cuelgan de nada.

    Las tareas de fondo consultan la base cada pocos segundos (el publicador de eventos cada 0,5 s).
    Sin esto, cada consulta suelta sería una traza propia y taparía las que importan. Lo que sí
    interesa de esas tareas (un despliegue revisado, un evento publicado) abre un tramo raíz propio
    y sus consultas cuelgan de él.
    """

    def __init__(self, root: Sampler) -> None:
        self.root = root

    def should_sample(
        self,
        parent_context: context.Context | None,
        trace_id: int,
        name: str,
        kind: SpanKind | None = None,
        attributes: Attributes = None,
        links: Sequence[Link] | None = None,
        trace_state=None,
    ) -> SamplingResult:
        if kind == SpanKind.CLIENT:
            return ALWAYS_OFF.should_sample(parent_context, trace_id, name, kind, attributes, links, trace_state)
        return self.root.should_sample(parent_context, trace_id, name, kind, attributes, links, trace_state)

    def get_description(self) -> str:
        return f"SkipOrphanClients{{{self.root.get_description()}}}"


def sampler(ratio: float = 1.0) -> Sampler:
    """Si la petición ya viene con decisión (de Caddy), se respeta; si es raíz, se aplica la proporción."""
    return ParentBased(root=SkipOrphanClients(TraceIdRatioBased(ratio)))


def setup(service: str) -> bool:
    """Configura el envío de trazas a Jaeger (OTLP por HTTP). Devuelve False si está desactivado."""
    global enabled
    endpoint = os.environ.get("OTEL_EXPORTER_OTLP_ENDPOINT")
    if not endpoint or os.environ.get("OTEL_SDK_DISABLED", "").lower() == "true":
        return False
    from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter

    ratio = float(os.environ.get("GMS_TRACE_RATIO", "1.0"))
    resource = Resource.create({"service.name": os.environ.get("OTEL_SERVICE_NAME", service)})
    provider = TracerProvider(resource=resource, sampler=sampler(ratio))
    # Lotes pequeños: la serialización protobuf (en C) retiene el GIL mientras dura. Con el lote por
    # defecto (512 tramos) cada ~50 peticiones una se paraba ~16 ms (p99 de 5 a 21 ms); con 64, p99 9 ms.
    batch = int(os.environ.get("OTEL_BSP_MAX_EXPORT_BATCH_SIZE", "64"))
    provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter(), max_export_batch_size=batch))
    trace.set_tracer_provider(provider)
    instrument_libraries()
    enabled = True
    log.info("Trazas OpenTelemetry → %s (servicio %s, muestreo %.0f %%)", endpoint, service, ratio * 100)
    return True


def instrument_libraries() -> None:
    """PostgreSQL (asyncpg, por debajo de SQLAlchemy), Redis, httpx (JWKS de Keycloak) y S3 (botocore)."""
    from opentelemetry.instrumentation.asyncpg import AsyncPGInstrumentor
    from opentelemetry.instrumentation.botocore import BotocoreInstrumentor
    from opentelemetry.instrumentation.httpx import HTTPXClientInstrumentor
    from opentelemetry.instrumentation.redis import RedisInstrumentor

    AsyncPGInstrumentor().instrument()
    RedisInstrumentor().instrument()
    HTTPXClientInstrumentor().instrument()
    BotocoreInstrumentor().instrument()


def instrument_app(app) -> None:
    if not enabled:
        return
    from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor

    FastAPIInstrumentor.instrument_app(app, excluded_urls=EXCLUDED_URLS, exclude_spans=["receive", "send"])


def current_traceparent() -> str | None:
    """La traza activa como cabecera W3C `traceparent`, o None si no se está trazando."""
    carrier: dict[str, str] = {}
    propagate.inject(carrier)
    return carrier.get("traceparent")


def context_from(traceparent: str | None) -> context.Context | None:
    if not traceparent:
        return None
    return propagate.extract({"traceparent": traceparent})


def trace_id() -> str | None:
    """Identificador de la traza activa (32 hex) para enseñarlo en errores y cabeceras.

    None si la traza no se guarda (muestreo): un identificador que no está en Jaeger solo despista.
    """
    span_context = trace.get_current_span().get_span_context()
    if not span_context.is_valid or not span_context.trace_flags.sampled:
        return None
    return format(span_context.trace_id, "032x")
