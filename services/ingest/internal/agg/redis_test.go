package agg

import (
	"context"
	"io"
	"log/slog"
	"os"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"
)

// Prueba de extremo a extremo con un Redis real (se salta si no hay: GMS_TEST_REDIS=redis://…).
func TestAggregatesFromARealStream(t *testing.T) {
	url := os.Getenv("GMS_TEST_REDIS")
	if url == "" {
		t.Skip("sin GMS_TEST_REDIS")
	}
	opts, _ := redis.ParseURL(url)
	rdb := redis.NewClient(opts)
	ctx := context.Background()
	stream := "test:telemetry:" + time.Now().Format("150405.000")
	defer rdb.Del(ctx, stream)

	for i, s := range []string{"ana", "bea", "ana"} {
		v := []string{"40", "60", "20"}[i]
		rdb.XAdd(ctx, &redis.XAddArgs{Stream: stream, Values: []any{"g", "juego", "e", "qa", "t", "perf", "sess", s, "v", v}})
	}
	ctx2, cancel := context.WithCancel(ctx)
	a := &Aggregator{Client: rdb, Stream: stream, Consumer: "t", Log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	done := make(chan struct{})
	go func() { _ = a.Run(ctx2); close(done) }()

	minute := time.Now().UTC().Format("200601021504")
	key := "gms:tm:juego:qa:" + minute
	defer rdb.Del(ctx, key, "gms:tp:juego:qa:"+minute)
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) && rdb.HGet(ctx, key, "events").Val() != "3" {
		time.Sleep(50 * time.Millisecond)
	}
	cancel()
	<-done
	h := rdb.HGetAll(ctx, key).Val()
	if h["events"] != "3" || h["n:perf"] != "3" || h["sum:perf"] != "120" || h["fps_lt30"] != "1" || h["fps_ge55"] != "1" {
		t.Fatalf("agregados = %v", h)
	}
	if n := rdb.PFCount(ctx, "gms:tp:juego:qa:"+minute).Val(); n != 2 {
		t.Fatalf("jugadores únicos = %d", n)
	}
	if pending := rdb.XPending(ctx, stream, Group).Val(); pending.Count != 0 {
		t.Fatalf("quedan %d sin confirmar", pending.Count)
	}
}
