// gms-ingest recibe la telemetría de los juegos y la agrega en tiempo real.
//
//	POST /v1/events   lote de eventos (cabecera X-GMS-Key o ?key=)
//	GET  /health      estado
//	GET  /metrics     contadores en formato Prometheus
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"

	"github.com/dp2005dario/GMS/services/ingest/internal/agg"
	"github.com/dp2005dario/GMS/services/ingest/internal/ingest"
	"github.com/dp2005dario/GMS/services/ingest/internal/keys"
)

func main() {
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	if err := run(log); err != nil {
		log.Error("gms-ingest se detuvo", "error", err)
		os.Exit(1)
	}
}

func env(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return fallback
}

func run(log *slog.Logger) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	ropts, err := redis.ParseURL(env("REDIS_URL", "redis://localhost:6379/0"))
	if err != nil {
		return err
	}
	rdb := redis.NewClient(ropts)
	defer rdb.Close()

	pool, err := pgxpool.New(ctx, env("APP_DATABASE_URL", "postgres://gms_app:gms_app@localhost:5432/gms"))
	if err != nil {
		return err
	}
	defer pool.Close()

	rate, _ := strconv.ParseFloat(env("RATE_PER_KEY", "200"), 64)
	metrics := &ingest.Metrics{}
	handler := &ingest.Handler{Keys: keys.NewPostgres(pool), Sink: ingest.RedisSink{Client: rdb}, Metrics: metrics, RatePerKey: rate}

	mux := http.NewServeMux()
	mux.Handle("/v1/events", handler)
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		c, cancel := context.WithTimeout(r.Context(), time.Second)
		defer cancel()
		if err := rdb.Ping(c).Err(); err != nil {
			http.Error(w, `{"status":"redis caído"}`, http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"status":"ok","service":"gms-ingest"}`))
	})
	mux.HandleFunc("GET /metrics", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain; version=0.0.4")
		for name, v := range map[string]int64{
			"requests_total": metrics.Requests.Load(), "batches_accepted_total": metrics.Accepted.Load(),
			"requests_rejected_total": metrics.Rejected.Load(), "requests_rate_limited_total": metrics.Limited.Load(),
			"events_total": metrics.Events.Load(), "errors_total": metrics.Errors.Load(),
		} {
			fmt.Fprintf(w, "gms_ingest_%s %d\n", name, v)
		}
	})

	server := &http.Server{
		Addr:              ":" + env("PORT", "8081"),
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       90 * time.Second,
	}

	host, _ := os.Hostname()
	aggregator := &agg.Aggregator{Client: rdb, Stream: ingest.Stream, Consumer: "agg-" + host, Log: log}
	go func() {
		if err := aggregator.Run(ctx); err != nil {
			log.Error("agregador", "error", err)
		}
	}()

	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = server.Shutdown(shutdown)
	}()
	log.Info("gms-ingest escuchando", "addr", server.Addr)
	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}
