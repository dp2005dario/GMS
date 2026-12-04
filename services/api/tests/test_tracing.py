"""Trazas: muestreo, cabecera X-Trace-Id y continuidad de la traza a través de la outbox."""

import asyncio
from uuid import UUID

import asyncpg
import pytest
from opentelemetry import context as otel_context
from opentelemetry import trace
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
from opentelemetry.trace import SpanKind

from app import events, tracing
from app.db import sa_url
from tests.conftest import OWNER_URL, as_user

ANA = as_user("trazas@cronos.dev")


@pytest.fixture(scope="module")
def spans():
    """Un proveedor de trazas en memoria (OpenTelemetry solo admite fijar el global una vez)."""
    exporter = InMemorySpanExporter()
    provider = trace.get_tracer_provider()
    if not isinstance(provider, TracerProvider):
        provider = TracerProvider(sampler=tracing.sampler())
        trace.set_tracer_provider(provider)
    provider.add_span_processor(SimpleSpanProcessor(exporter))
    yield exporter
    exporter.clear()


def decision(sampler, kind, parent=None) -> bool:
    return sampler.should_sample(parent, 0xABC, "tramo", kind).decision.is_sampled()


def test_orphan_client_spans_are_dropped_but_requests_and_children_are_kept():
    sampler = tracing.sampler()
    assert not decision(sampler, SpanKind.CLIENT)  # consulta suelta de una tarea de fondo
    assert decision(sampler, SpanKind.SERVER)  # una petición
    assert decision(sampler, SpanKind.INTERNAL)  # trabajo explícito (revisar un despliegue…)

    parent = tracing.context_from("00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01")
    assert decision(sampler, SpanKind.CLIENT, parent)  # consulta dentro de una petición trazada
    unsampled = tracing.context_from("00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-00")
    assert not decision(sampler, SpanKind.SERVER, unsampled)  # Caddy decidió no trazarla


def test_ratio_applies_only_to_new_traces():
    sampler = tracing.sampler(0.0)
    assert not decision(sampler, SpanKind.SERVER)
    parent = tracing.context_from("00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01")
    assert decision(sampler, SpanKind.SERVER, parent)


def test_setup_is_off_without_an_endpoint(monkeypatch):
    monkeypatch.delenv("OTEL_EXPORTER_OTLP_ENDPOINT", raising=False)
    assert tracing.setup("gms-test") is False


def test_trace_id_header(spans):
    from app.main import TraceIdHeader

    async def endpoint(scope, receive, send):
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b"ok"})

    async def call() -> tuple[list, str]:
        sent = []

        async def send(message):
            sent.append(message)

        with tracing.tracer.start_as_current_span("petición") as span:
            await TraceIdHeader(endpoint)({"type": "http"}, None, send)
            expected = format(span.get_span_context().trace_id, "032x")
        return sent[0]["headers"], expected

    headers, expected = asyncio.run(call())
    assert (b"x-trace-id", expected.encode()) in headers


def test_unsampled_traces_get_no_trace_id(spans):
    unsampled = tracing.context_from("00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-00")
    token = otel_context.attach(unsampled)
    try:
        with tracing.tracer.start_as_current_span("petición no muestreada"):
            assert tracing.trace_id() is None  # no se anuncia una traza que Jaeger no tendrá
    finally:
        otel_context.detach(token)
    with tracing.tracer.start_as_current_span("petición"):
        assert tracing.trace_id() is not None


def test_event_continues_the_trace_of_the_request_that_created_it(client, spans):
    from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
    from sqlalchemy.pool import NullPool

    studio = client.post("/v1/studios", json={"name": "Trazas SA"}, headers=ANA).json()

    async def scenario():
        engine = create_async_engine(sa_url(OWNER_URL), poolclass=NullPool)
        with tracing.tracer.start_as_current_span("POST /v1/studios/{id}/games", kind=SpanKind.SERVER) as request:
            async with engine.begin() as conn:
                async with AsyncSession(bind=conn) as session:
                    await events.emit(
                        session,
                        studio_id=UUID(studio["id"]),
                        event_type="game.created",
                        resource_type="game",
                        resource_id=None,
                        payload={"name": "Traza"},
                    )
        await engine.dispose()

        class Sink:
            published: list[dict] = []

            async def publish(self, fields):
                self.published.append(fields)

        conn = await asyncpg.connect(OWNER_URL)
        try:
            while await events.publish_pending(conn, Sink()):
                pass
        finally:
            await conn.close()
        return request.get_span_context(), Sink.published

    request, published = asyncio.run(scenario())
    mine = [e for e in published if e["studio_id"] == studio["id"] and e["type"] == "game.created"]
    assert len(mine) == 1
    trace_hex = format(request.trace_id, "032x")
    assert mine[0]["traceparent"].split("-")[1] == trace_hex  # el mensaje de Redis lleva la traza

    publish = [s for s in spans.get_finished_spans() if s.name == "gms:events publish"]
    span = next(s for s in publish if s.attributes["messaging.message.id"] == mine[0]["id"])
    assert span.context.trace_id == request.trace_id
    assert span.parent.span_id == request.span_id  # cuelga de la petición, no es una traza suelta
    assert span.kind == SpanKind.PRODUCER


def test_events_without_a_trace_still_publish(client):
    """Eventos de antes de la migración o de peticiones sin trazar: traceparent vacío, nada falla."""
    studio = client.post("/v1/studios", json={"name": "Sin Traza"}, headers=ANA).json()

    async def run():
        published = []

        class Sink:
            async def publish(self, fields):
                published.append(fields)

        conn = await asyncpg.connect(OWNER_URL)
        try:
            await conn.execute("UPDATE outbox SET traceparent = NULL WHERE published_at IS NULL")
            while await events.publish_pending(conn, Sink()):
                pass
        finally:
            await conn.close()
        return published

    assert any(e["studio_id"] == studio["id"] and e["type"] == "studio.created" for e in asyncio.run(run()))
