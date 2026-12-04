// Package ingest recibe lotes de eventos de los juegos y los deja en un flujo de Redis.
//
// La ruta caliente hace lo mínimo: validar la clave (con caché), validar el lote y un XADD en
// tubería. Responde 202 sin esperar a la agregación, que corre aparte (paquete agg).
package ingest

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/trace"

	"github.com/dp2005dario/GMS/services/ingest/internal/keys"
)

const (
	MaxBody      = 256 << 10 // 256 KB por petición
	MaxEvents    = 500       // por lote
	MaxData      = 1024      // bytes de datos libres por evento
	MaxSessionID = 64
)

var (
	typePattern    = regexp.MustCompile(`^[a-z][a-z0-9_]{0,31}$`)
	versionPattern = regexp.MustCompile(`^[0-9A-Za-z._+-]{1,32}$`)
)

// Event es un evento tal como lo envía el SDK.
type Event struct {
	Type string          `json:"type"`
	V    *float64        `json:"v,omitempty"`
	Data json.RawMessage `json:"data,omitempty"`
}

type Batch struct {
	Session string `json:"session"`
	// Version es la versión del juego con la que se juega («0.3.2+7»): permite comparar versiones
	// durante un lanzamiento gradual y revertir la nueva si va peor.
	Version string  `json:"version,omitempty"`
	Events  []Event `json:"events"`
}

// Record es lo que se escribe en el flujo: el evento con su origen ya resuelto.
type Record struct {
	Source  keys.Source
	Session string
	Version string
	Type    string
	V       *float64
	Data    string
}

// Sink guarda los registros (Redis en producción, memoria en los tests).
type Sink interface {
	Write(ctx context.Context, records []Record) error
}

// Metrics son los contadores que expone /metrics en formato Prometheus.
type Metrics struct {
	Requests, Accepted, Rejected, Limited, Events, Errors atomic.Int64
}

type Handler struct {
	Keys    keys.Resolver
	Sink    Sink
	Metrics *Metrics
	// RatePerKey es cuántas peticiones por segundo admite cada clave (con ráfagas del doble).
	RatePerKey float64
	limiter    limiter
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h.Metrics.Requests.Add(1)
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-GMS-Key")
	w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if r.Method != http.MethodPost {
		h.fail(w, http.StatusMethodNotAllowed, "usa POST")
		return
	}
	// sendBeacon no permite cabeceras: la clave puede ir también en ?key=
	key := r.Header.Get("X-GMS-Key")
	if key == "" {
		key = r.URL.Query().Get("key")
	}
	source, err := h.Keys.Resolve(r.Context(), key)
	if errors.Is(err, keys.ErrInvalid) {
		h.fail(w, http.StatusUnauthorized, err.Error())
		return
	}
	if err != nil {
		trace.SpanFromContext(r.Context()).RecordError(err)
		h.Metrics.Errors.Add(1)
		h.fail(w, http.StatusServiceUnavailable, "no se pudo validar la clave")
		return
	}
	if !h.limiter.allow(keys.Hash(key), h.RatePerKey, time.Now()) {
		h.Metrics.Limited.Add(1)
		w.Header().Set("Retry-After", "1")
		h.fail(w, http.StatusTooManyRequests, "demasiadas peticiones con esta clave")
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, MaxBody))
	if err != nil {
		h.fail(w, http.StatusRequestEntityTooLarge, "el lote supera 256 KB")
		return
	}
	var batch Batch
	if err := json.Unmarshal(body, &batch); err != nil {
		h.fail(w, http.StatusBadRequest, "JSON no válido")
		return
	}
	span := trace.SpanFromContext(r.Context())
	span.SetAttributes(
		attribute.String("gms.studio_id", source.StudioID),
		attribute.String("gms.game_id", source.GameID),
		attribute.String("gms.environment", source.Env),
		attribute.String("gms.game.version", batch.Version),
		attribute.Int("gms.events", len(batch.Events)),
	)
	records, err := Validate(batch, source)
	if err != nil {
		h.fail(w, http.StatusUnprocessableEntity, err.Error())
		return
	}
	if err := h.Sink.Write(r.Context(), records); err != nil {
		span.RecordError(err)
		span.SetStatus(codes.Error, "no se pudieron guardar los eventos")
		h.Metrics.Errors.Add(1)
		h.fail(w, http.StatusServiceUnavailable, "no se pudieron guardar los eventos")
		return
	}
	h.Metrics.Accepted.Add(1)
	h.Metrics.Events.Add(int64(len(records)))
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusAccepted)
	_, _ = w.Write([]byte(`{"accepted":` + strconv.Itoa(len(records)) + `}`))
}

func (h *Handler) fail(w http.ResponseWriter, code int, msg string) {
	h.Metrics.Rejected.Add(1)
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	out, _ := json.Marshal(map[string]string{"detail": msg})
	_, _ = w.Write(out)
}

// Validate comprueba el lote entero: o entra completo o no entra nada.
func Validate(b Batch, source keys.Source) ([]Record, error) {
	if b.Session == "" || len(b.Session) > MaxSessionID {
		return nil, errors.New("falta el identificador de sesión (máx. 64 caracteres)")
	}
	if b.Version != "" && !versionPattern.MatchString(b.Version) {
		return nil, errors.New("versión no válida (máx. 32 caracteres: letras, números y . _ + -)")
	}
	if len(b.Events) == 0 || len(b.Events) > MaxEvents {
		return nil, errors.New("el lote debe tener entre 1 y 500 eventos")
	}
	out := make([]Record, 0, len(b.Events))
	for i, e := range b.Events {
		if !typePattern.MatchString(e.Type) {
			return nil, errors.New("evento " + strconv.Itoa(i) + ": tipo no válido (minúsculas, números y _; máx. 32)")
		}
		if len(e.Data) > MaxData {
			return nil, errors.New("evento " + strconv.Itoa(i) + ": los datos superan 1 KB")
		}
		out = append(out, Record{Source: source, Session: b.Session, Version: b.Version, Type: e.Type, V: e.V, Data: string(e.Data)})
	}
	return out, nil
}

// limiter es un cubo de fichas por clave: rápido, en memoria y sin dependencias.
type limiter struct {
	mu      sync.Mutex
	buckets map[string]*bucket
	swept   time.Time
}

type bucket struct {
	tokens float64
	last   time.Time
}

func (l *limiter) allow(id string, rate float64, now time.Time) bool {
	if rate <= 0 {
		return true
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.buckets == nil {
		l.buckets = map[string]*bucket{}
	}
	burst := rate * 2
	b, ok := l.buckets[id]
	if !ok {
		b = &bucket{tokens: burst, last: now}
		l.buckets[id] = b
	}
	b.tokens = min(burst, b.tokens+now.Sub(b.last).Seconds()*rate)
	b.last = now
	if now.Sub(l.swept) > time.Minute {
		for k, v := range l.buckets {
			if now.Sub(v.last) > 5*time.Minute {
				delete(l.buckets, k)
			}
		}
		l.swept = now
	}
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}
