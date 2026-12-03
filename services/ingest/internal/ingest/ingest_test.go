package ingest

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/dp2005dario/GMS/services/ingest/internal/keys"
)

const key = "gms_prod_0190aaaa0000700080000000000000aa_secreto"

type memory struct {
	mu      sync.Mutex
	records []Record
}

func (m *memory) Write(_ context.Context, r []Record) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.records = append(m.records, r...)
	return nil
}

func newHandler() (*Handler, *memory) {
	sink := &memory{}
	return &Handler{
		Keys:       keys.Static{key: {StudioID: "s", GameID: "g", Env: "prod"}},
		Sink:       sink,
		Metrics:    &Metrics{},
		RatePerKey: 5,
	}, sink
}

func post(h http.Handler, body, k string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/v1/events", strings.NewReader(body))
	if k != "" {
		req.Header.Set("X-GMS-Key", k)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestAcceptsAValidBatch(t *testing.T) {
	h, sink := newHandler()
	rec := post(h, `{"session":"abc","events":[{"type":"session_start"},{"type":"perf","v":58.5,"data":{"gpu":"x"}}]}`, key)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("código %d: %s", rec.Code, rec.Body)
	}
	if len(sink.records) != 2 || sink.records[1].Source.Env != "prod" || *sink.records[1].V != 58.5 {
		t.Fatalf("registros = %+v", sink.records)
	}
	if h.Metrics.Events.Load() != 2 {
		t.Fatal("no cuenta los eventos")
	}
}

func TestKeyCanGoInQueryForSendBeacon(t *testing.T) {
	h, _ := newHandler()
	req := httptest.NewRequest(http.MethodPost, "/v1/events?key="+key, strings.NewReader(`{"session":"a","events":[{"type":"session_end"}]}`))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("código %d", rec.Code)
	}
}

func TestRejectsBadInput(t *testing.T) {
	h, sink := newHandler()
	cases := map[string]struct {
		body, key string
		code      int
	}{
		"sin clave":         {`{"session":"a","events":[{"type":"x"}]}`, "", 401},
		"clave desconocida": {`{"session":"a","events":[{"type":"x"}]}`, "gms_prod_0190aaaa0000700080000000000000ab_otro", 401},
		"json roto":         {`{"session":`, key, 400},
		"sin sesión":        {`{"events":[{"type":"x"}]}`, key, 422},
		"tipo raro":         {`{"session":"a","events":[{"type":"DROP TABLE"}]}`, key, 422},
		"lote vacío":        {`{"session":"a","events":[]}`, key, 422},
		"datos enormes":     {`{"session":"a","events":[{"type":"x","data":"` + strings.Repeat("a", 2000) + `"}]}`, key, 422},
	}
	for name, c := range cases {
		h.limiter = limiter{} // que el límite no interfiera
		if rec := post(h, c.body, c.key); rec.Code != c.code {
			t.Errorf("%s: código %d, esperaba %d (%s)", name, rec.Code, c.code, rec.Body)
		}
	}
	if len(sink.records) != 0 {
		t.Fatal("un lote rechazado no debe guardar nada")
	}
}

func TestBodyLimit(t *testing.T) {
	h, _ := newHandler()
	big := `{"session":"a","events":[` + strings.Repeat(`{"type":"x"},`, 30000) + `{"type":"x"}]}`
	if rec := post(h, big, key); rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("código %d", rec.Code)
	}
}

func TestRateLimitPerKey(t *testing.T) {
	h, _ := newHandler() // 5/s con ráfaga de 10
	ok, limited := 0, 0
	for range 15 {
		switch post(h, `{"session":"a","events":[{"type":"x"}]}`, key).Code {
		case http.StatusAccepted:
			ok++
		case http.StatusTooManyRequests:
			limited++
		}
	}
	if ok != 10 || limited != 5 {
		t.Fatalf("aceptadas %d, limitadas %d", ok, limited)
	}
}

func TestLimiterRefills(t *testing.T) {
	var l limiter
	now := time.Now()
	for range 4 {
		l.allow("k", 2, now)
	}
	if l.allow("k", 2, now) {
		t.Fatal("debería estar vacío")
	}
	if !l.allow("k", 2, now.Add(600*time.Millisecond)) {
		t.Fatal("debería haberse rellenado una ficha")
	}
}

func TestVersionIsValidatedAndKept(t *testing.T) {
	h, sink := newHandler()
	if rec := post(h, `{"session":"a","version":"0.3.2+7","events":[{"type":"error"}]}`, key); rec.Code != http.StatusAccepted {
		t.Fatalf("código %d", rec.Code)
	}
	if sink.records[0].Version != "0.3.2+7" {
		t.Fatalf("versión = %q", sink.records[0].Version)
	}
	if rec := post(h, `{"session":"a","version":"0.3 2;DROP","events":[{"type":"x"}]}`, key); rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("versión rara aceptada: %d", rec.Code)
	}
}
