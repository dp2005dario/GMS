// Package tracing envía las trazas del servicio a Jaeger con OpenTelemetry (OTLP por HTTP).
//
// Las peticiones llegan desde Caddy con la cabecera W3C «traceparent»: aquí se continúa esa traza y
// cada comando de Redis y consulta a PostgreSQL cuelga de la petición que lo provocó.
//
// Sin OTEL_EXPORTER_OTLP_ENDPOINT no se configura nada y OpenTelemetry no hace nada (tests, local).
package tracing

import (
	"context"
	"os"
	"strconv"
	"strings"

	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	"go.opentelemetry.io/otel/propagation"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	semconv "go.opentelemetry.io/otel/semconv/v1.40.0"
	"go.opentelemetry.io/otel/trace"
)

// Sampler respeta la decisión de quien llama (Caddy) y, en las trazas nuevas, aplica la proporción.
// Los tramos de cliente sueltos (el agregador lee de Redis cada pocos milisegundos) no se guardan:
// taparían las trazas que importan.
func Sampler(ratio float64) sdktrace.Sampler {
	return sdktrace.ParentBased(skipOrphanClients{root: sdktrace.TraceIDRatioBased(ratio)})
}

type skipOrphanClients struct{ root sdktrace.Sampler }

func (s skipOrphanClients) ShouldSample(p sdktrace.SamplingParameters) sdktrace.SamplingResult {
	if p.Kind == trace.SpanKindClient {
		return sdktrace.SamplingResult{
			Decision:   sdktrace.Drop,
			Tracestate: trace.SpanContextFromContext(p.ParentContext).TraceState(),
		}
	}
	return s.root.ShouldSample(p)
}

func (s skipOrphanClients) Description() string {
	return "SkipOrphanClients{" + s.root.Description() + "}"
}

// Setup configura el proveedor global. Devuelve la función que vacía lo pendiente al apagar.
func Setup(ctx context.Context, service string) (func(context.Context) error, error) {
	otel.SetTextMapPropagator(propagation.TraceContext{})
	if os.Getenv("OTEL_EXPORTER_OTLP_ENDPOINT") == "" || strings.EqualFold(os.Getenv("OTEL_SDK_DISABLED"), "true") {
		return func(context.Context) error { return nil }, nil
	}
	exporter, err := otlptracehttp.New(ctx) // lee OTEL_EXPORTER_OTLP_ENDPOINT
	if err != nil {
		return nil, err
	}
	ratio := 1.0
	if v, err := strconv.ParseFloat(os.Getenv("GMS_TRACE_RATIO"), 64); err == nil {
		ratio = v
	}
	if name := os.Getenv("OTEL_SERVICE_NAME"); name != "" {
		service = name
	}
	provider := sdktrace.NewTracerProvider(
		sdktrace.WithBatcher(exporter),
		sdktrace.WithSampler(Sampler(ratio)),
		sdktrace.WithResource(resource.NewSchemaless(semconv.ServiceName(service))),
	)
	otel.SetTracerProvider(provider)
	return provider.Shutdown, nil
}
