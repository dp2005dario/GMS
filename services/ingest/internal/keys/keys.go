// Package keys valida las claves de entorno de los juegos (gms_<entorno>_<estudio>_<secreto>).
//
// Solo se guarda el SHA-256 de cada clave. La consulta respeta el aislamiento por estudio de
// PostgreSQL (Row Level Security): se fija app.studio_id antes de buscar el hash.
package keys

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ErrInvalid se devuelve para claves mal formadas, desconocidas o revocadas.
var ErrInvalid = errors.New("clave de juego no válida o revocada")

// Source identifica de dónde vienen los eventos.
type Source struct {
	StudioID string
	GameID   string
	Env      string
}

// Resolver traduce una clave en su juego y entorno.
type Resolver interface {
	Resolve(ctx context.Context, key string) (Source, error)
}

// Parse comprueba el formato y extrae el estudio (en hexadecimal) de la clave.
func Parse(key string) (studioHex string, ok bool) {
	parts := strings.SplitN(key, "_", 4)
	if len(parts) != 4 || parts[0] != "gms" || len(parts[2]) != 32 || parts[3] == "" {
		return "", false
	}
	if _, err := hex.DecodeString(parts[2]); err != nil {
		return "", false
	}
	return parts[2], true
}

// Hash es el mismo que usa la API al crear la clave.
func Hash(key string) string {
	sum := sha256.Sum256([]byte(key))
	return hex.EncodeToString(sum[:])
}

func uuidFromHex(h string) string {
	return h[0:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:32]
}

// Postgres busca la clave en la base de datos y guarda el resultado en memoria un rato:
// con miles de jugadores enviando eventos, la base de datos casi no se entera.
type Postgres struct {
	Pool     *pgxpool.Pool
	TTL      time.Duration
	NegTTL   time.Duration
	mu       sync.Mutex
	cache    map[string]cached
	lastTrim time.Time
}

type cached struct {
	source  Source
	err     error
	expires time.Time
}

func NewPostgres(pool *pgxpool.Pool) *Postgres {
	return &Postgres{Pool: pool, TTL: time.Minute, NegTTL: 10 * time.Second, cache: map[string]cached{}}
}

func (p *Postgres) Resolve(ctx context.Context, key string) (Source, error) {
	studioHex, ok := Parse(key)
	if !ok {
		return Source{}, ErrInvalid
	}
	hash := Hash(key)
	now := time.Now()
	p.mu.Lock()
	if c, hit := p.cache[hash]; hit && now.Before(c.expires) {
		p.mu.Unlock()
		return c.source, c.err
	}
	p.mu.Unlock()

	source, err := p.lookup(ctx, uuidFromHex(studioHex), hash)
	if err != nil && !errors.Is(err, ErrInvalid) {
		return Source{}, err // fallo de la base de datos: no se guarda en caché
	}
	ttl := p.TTL
	if err != nil {
		ttl = p.NegTTL
	}
	p.mu.Lock()
	p.cache[hash] = cached{source: source, err: err, expires: now.Add(ttl)}
	if now.Sub(p.lastTrim) > time.Minute {
		for k, c := range p.cache {
			if now.After(c.expires) {
				delete(p.cache, k)
			}
		}
		p.lastTrim = now
	}
	p.mu.Unlock()
	return source, err
}

func (p *Postgres) lookup(ctx context.Context, studioID, hash string) (Source, error) {
	var s Source
	err := pgx.BeginFunc(ctx, p.Pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SELECT set_config('app.studio_id', $1, true)", studioID); err != nil {
			return err
		}
		return tx.QueryRow(ctx, `
			SELECT k.studio_id::text, k.game_id::text, e.name
			FROM api_keys k JOIN environments e ON e.id = k.environment_id
			WHERE k.key_hash = $1 AND k.revoked_at IS NULL`, hash).Scan(&s.StudioID, &s.GameID, &s.Env)
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return Source{}, ErrInvalid
	}
	return s, err
}

// Static sirve para pruebas y para la prueba de carga sin base de datos.
type Static map[string]Source

func (s Static) Resolve(_ context.Context, key string) (Source, error) {
	if src, ok := s[key]; ok {
		return src, nil
	}
	return Source{}, ErrInvalid
}
