package tracing

import (
	"context"
	"testing"

	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/trace"
)

func sampled(s sdktrace.Sampler, kind trace.SpanKind, parent context.Context) bool {
	id := trace.TraceID{0x0a, 0xf7, 0x65, 0x19}
	r := s.ShouldSample(sdktrace.SamplingParameters{ParentContext: parent, TraceID: id, Name: "tramo", Kind: kind})
	return r.Decision == sdktrace.RecordAndSample
}

func parent(flags trace.TraceFlags) context.Context {
	sc := trace.NewSpanContext(trace.SpanContextConfig{
		TraceID: trace.TraceID{1}, SpanID: trace.SpanID{2}, TraceFlags: flags, Remote: true,
	})
	return trace.ContextWithRemoteSpanContext(context.Background(), sc)
}

func TestSampler(t *testing.T) {
	s := Sampler(1)
	if sampled(s, trace.SpanKindClient, context.Background()) {
		t.Error("un comando de Redis suelto (agregador) no debe guardarse")
	}
	if !sampled(s, trace.SpanKindServer, context.Background()) {
		t.Error("una petición sin traza previa debe trazarse")
	}
	if !sampled(s, trace.SpanKindClient, parent(trace.FlagsSampled)) {
		t.Error("un comando dentro de una petición trazada debe guardarse")
	}
	if sampled(s, trace.SpanKindServer, parent(0)) {
		t.Error("si Caddy decidió no trazar, se respeta")
	}
	if !sampled(Sampler(0), trace.SpanKindServer, parent(trace.FlagsSampled)) {
		t.Error("la proporción solo se aplica a trazas nuevas")
	}
}

func TestSetupIsOffWithoutEndpoint(t *testing.T) {
	t.Setenv("OTEL_EXPORTER_OTLP_ENDPOINT", "")
	shutdown, err := Setup(context.Background(), "gms-test")
	if err != nil || shutdown(context.Background()) != nil {
		t.Fatal("sin endpoint, Setup no debe fallar", err)
	}
}
