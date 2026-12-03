package ingest

import (
	"context"
	"strconv"

	"github.com/redis/go-redis/v9"
)

// Stream es el flujo de Redis donde caen todos los eventos de todos los juegos.
const Stream = "gms:telemetry"

// StreamMaxLen acota la memoria: si la agregación se para, se descartan los más antiguos.
const StreamMaxLen = 1_000_000

type RedisSink struct{ Client *redis.Client }

func (s RedisSink) Write(ctx context.Context, records []Record) error {
	pipe := s.Client.Pipeline()
	for _, r := range records {
		values := []any{"s", r.Source.StudioID, "g", r.Source.GameID, "e", r.Source.Env, "sess", r.Session, "t", r.Type}
		if r.Version != "" {
			values = append(values, "ver", r.Version)
		}
		if r.V != nil {
			values = append(values, "v", strconv.FormatFloat(*r.V, 'g', -1, 64))
		}
		if r.Data != "" {
			values = append(values, "d", r.Data)
		}
		pipe.XAdd(ctx, &redis.XAddArgs{Stream: Stream, MaxLen: StreamMaxLen, Approx: true, Values: values})
	}
	_, err := pipe.Exec(ctx)
	return err
}
