// Package agg resume el flujo de eventos en series por minuto que la web dibuja en directo.
//
// Lee con un grupo de consumidores de Redis (si el servicio se reinicia, retoma lo pendiente)
// y escribe por juego, entorno y minuto:
//   - gms:tm:<juego>:<entorno>:<minuto>  hash con contadores (eventos, por tipo, FPS…)
//   - gms:tp:<juego>:<entorno>:<minuto>  HyperLogLog de sesiones: jugadores únicos con 12 KB fijos
//   - gms:tv:/gms:tvp:<juego>:<entorno>:<versión>:<minuto>  lo mismo por versión del juego, para
//     comparar la versión nueva con la estable durante un lanzamiento gradual
//
// El minuto sale de la hora del servidor al recibir (el ID del flujo), no del reloj del jugador.
// La entrega es «al menos una vez»: tras una caída se puede contar dos veces un lote; para paneles
// en directo es aceptable y mucho más simple que la exactitud transaccional.
package agg

import (
	"context"
	"errors"
	"log/slog"
	"strconv"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"
)

const (
	Group     = "agg"
	TTL       = 48 * time.Hour
	BatchSize = 1000
)

// Update son los incrementos que produce un evento.
type Update struct {
	Counters string // clave del hash
	Sessions string // clave del HyperLogLog
	// Las mismas cifras por versión (vacías si el juego no indicó versión)
	VersionCounters string
	VersionSessions string
	Session         string
	Incr            map[string]int64
	IncrFloat       map[string]float64
}

// Minute convierte el ID de una entrada del flujo ("1733270400000-0") en su minuto UTC.
func Minute(id string) (string, error) {
	ms, err := strconv.ParseInt(strings.SplitN(id, "-", 2)[0], 10, 64)
	if err != nil {
		return "", err
	}
	return time.UnixMilli(ms).UTC().Format("200601021504"), nil
}

// Apply calcula qué hay que sumar por un evento. Es una función pura: fácil de probar.
func Apply(id string, values map[string]any) (Update, error) {
	minute, err := Minute(id)
	if err != nil {
		return Update{}, err
	}
	game, _ := values["g"].(string)
	env, _ := values["e"].(string)
	kind, _ := values["t"].(string)
	session, _ := values["sess"].(string)
	if game == "" || env == "" || kind == "" {
		return Update{}, errors.New("evento sin juego, entorno o tipo")
	}
	suffix := game + ":" + env + ":" + minute
	version, _ := values["ver"].(string)
	u := Update{
		Counters:  "gms:tm:" + suffix,
		Sessions:  "gms:tp:" + suffix,
		Session:   session,
		Incr:      map[string]int64{"events": 1, "type:" + kind: 1},
		IncrFloat: map[string]float64{},
	}
	if version != "" {
		vs := game + ":" + env + ":" + version + ":" + minute
		u.VersionCounters, u.VersionSessions = "gms:tv:"+vs, "gms:tvp:"+vs
	}
	if raw, ok := values["v"].(string); ok {
		if v, err := strconv.ParseFloat(raw, 64); err == nil {
			u.IncrFloat["sum:"+kind] = v
			u.IncrFloat["sq:"+kind] = v * v // suma de cuadrados: con ella se calcula la varianza
			u.Incr["n:"+kind] = 1
			if kind == "perf" { // v = FPS medios de los últimos segundos
				switch {
				case v < 30:
					u.Incr["fps_lt30"] = 1
				case v < 55:
					u.Incr["fps_30_55"] = 1
				default:
					u.Incr["fps_ge55"] = 1
				}
			}
		}
	}
	return u, nil
}

type Aggregator struct {
	Client   *redis.Client
	Stream   string
	Consumer string
	Log      *slog.Logger
}

// Run consume hasta que se cancela el contexto.
func (a *Aggregator) Run(ctx context.Context) error {
	err := a.Client.XGroupCreateMkStream(ctx, a.Stream, Group, "0").Err()
	if err != nil && !strings.Contains(err.Error(), "BUSYGROUP") {
		return err
	}
	// Primero lo que quedó pendiente de una ejecución anterior; después, lo nuevo
	start := "0"
	for ctx.Err() == nil {
		streams, err := a.Client.XReadGroup(ctx, &redis.XReadGroupArgs{
			Group: Group, Consumer: a.Consumer, Streams: []string{a.Stream, start}, Count: BatchSize, Block: 2 * time.Second,
		}).Result()
		if errors.Is(err, redis.Nil) || (err == nil && len(streams) == 0) {
			start = ">"
			continue
		}
		if err != nil {
			if ctx.Err() != nil {
				return nil
			}
			a.Log.Warn("lectura del flujo", "error", err)
			time.Sleep(time.Second)
			continue
		}
		messages := streams[0].Messages
		if start == "0" && len(messages) == 0 {
			start = ">"
			continue
		}
		if err := a.process(ctx, messages); err != nil {
			a.Log.Warn("agregación", "error", err)
			time.Sleep(time.Second)
		}
	}
	return nil
}

func (a *Aggregator) process(ctx context.Context, messages []redis.XMessage) error {
	pipe := a.Client.Pipeline()
	touched := map[string]bool{}
	ids := make([]string, 0, len(messages))
	for _, m := range messages {
		ids = append(ids, m.ID)
		u, err := Apply(m.ID, m.Values)
		if err != nil {
			continue // evento mal formado: se confirma igualmente para no atascar el flujo
		}
		targets := [][2]string{{u.Counters, u.Sessions}}
		if u.VersionCounters != "" {
			targets = append(targets, [2]string{u.VersionCounters, u.VersionSessions})
		}
		for _, t := range targets {
			for field, n := range u.Incr {
				pipe.HIncrBy(ctx, t[0], field, n)
			}
			for field, v := range u.IncrFloat {
				pipe.HIncrByFloat(ctx, t[0], field, v)
			}
			if u.Session != "" {
				pipe.PFAdd(ctx, t[1], u.Session)
			}
			touched[t[0]], touched[t[1]] = true, true
		}
	}
	for key := range touched {
		pipe.Expire(ctx, key, TTL)
	}
	pipe.XAck(ctx, a.Stream, Group, ids...)
	_, err := pipe.Exec(ctx)
	return err
}
