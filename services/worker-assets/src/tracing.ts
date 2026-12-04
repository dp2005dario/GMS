/**
 * Trazas (Jaeger). El worker de assets nunca empieza una traza: continúa la del worker de Python que le pide
 * el trabajo (cabecera `traceparent`), así en Jaeger se ve «procesar asset» de punta a punta.
 * Sin OTEL_EXPORTER_OTLP_ENDPOINT no se configura nada y la API de OpenTelemetry no hace nada.
 */

import { context, propagation, Span, SpanStatusCode, trace } from "@opentelemetry/api";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { AlwaysOffSampler, BatchSpanProcessor, NodeTracerProvider, ParentBasedSampler } from "@opentelemetry/sdk-trace-node";

export const tracer = trace.getTracer("gms-worker-assets");

export function setupTracing(): boolean {
  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (!endpoint || process.env.OTEL_SDK_DISABLED === "true") return false;
  const provider = new NodeTracerProvider({
    resource: resourceFromAttributes({ "service.name": process.env.OTEL_SERVICE_NAME ?? "gms-worker-assets" }),
    // Con padre: su decisión. Sin padre: nada (no hay trazas sueltas).
    sampler: new ParentBasedSampler({ root: new AlwaysOffSampler() }),
    spanProcessors: [new BatchSpanProcessor(new OTLPTraceExporter({ url: `${endpoint.replace(/\/$/, "")}/v1/traces` }))],
  });
  provider.register({ propagator: new W3CTraceContextPropagator() });
  return true;
}

/** Contexto de la traza que llega en las cabeceras de la petición. */
export function contextFrom(headers: Record<string, string | string[] | undefined>) {
  return propagation.extract(context.active(), headers);
}

/** Ejecuta `fn` dentro de un tramo hijo del contexto activo; marca el error si falla. */
export async function inSpan<T>(name: string, fn: (span: Span) => Promise<T>, attributes: Record<string, string | number> = {}): Promise<T> {
  return tracer.startActiveSpan(name, { attributes }, async (span) => {
    try {
      return await fn(span);
    } catch (error) {
      span.recordException(error as Error);
      span.setStatus({ code: SpanStatusCode.ERROR, message: String((error as Error).message ?? error).slice(0, 200) });
      throw error;
    } finally {
      span.end();
    }
  });
}
