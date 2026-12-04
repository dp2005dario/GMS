// Package backup hace, comprueba, poda y restaura las copias de PostgreSQL.
//
// Por cada base y cada copia se guardan tres objetos con la misma marca de tiempo:
//
//	postgres/<base>/<marca>.dump.age     volcado de pg_dump, cifrado con age
//	postgres/<base>/<marca>.roles.age    roles del clúster (sin contraseñas), cifrado
//	postgres/<base>/<marca>.json         manifiesto en claro: tamaños, SHA-256, filas por tabla y comprobación
//
// El manifiesto no lleva datos de los estudios, solo recuentos y hashes: así la retención y el listado
// funcionan sin la clave privada.
package backup

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"hash"
	"io"
	"log/slog"
	"os"
	"sort"
	"strings"
	"time"

	"github.com/dp2005dario/GMS/services/backup/internal/crypt"
	"github.com/dp2005dario/GMS/services/backup/internal/pg"
	"github.com/dp2005dario/GMS/services/backup/internal/retention"
	"github.com/dp2005dario/GMS/services/backup/internal/store"
)

const (
	prefix         = "postgres/"
	stampLayout    = "20060102T150405Z"
	manifestFormat = 1
)

// Uploader es una réplica fuera del PC (Azure). Solo sube: nunca lee ni borra.
type Uploader interface {
	Put(ctx context.Context, key string, r io.Reader, size int64) error
}

type Service struct {
	// URL de conexión del rol gms_backup; la base de la ruta se ignora.
	DBURL     string
	Databases []string
	Recipient string // clave pública de age
	Identity  string // clave privada; sin ella no se comprueban las copias
	Store     store.Store
	Offsite   Uploader // opcional
	Policy    retention.Policy
	Location  *time.Location
	Now       func() time.Time
	Log       *slog.Logger
}

type Verification struct {
	At       time.Time `json:"fecha"`
	OK       bool      `json:"ok"`
	Problems []string  `json:"problemas,omitempty"`
	Seconds  float64   `json:"segundos"`
}

type Manifest struct {
	Format     int           `json:"formato"`
	Database   string        `json:"base"`
	Stamp      string        `json:"marca"`
	CreatedAt  time.Time     `json:"fecha"`
	Server     string        `json:"version_postgres"`
	DumpKey    string        `json:"volcado"`
	DumpSize   int64         `json:"volcado_bytes"`
	DumpSHA256 string        `json:"volcado_sha256"`
	RolesKey   string        `json:"roles"`
	RolesSize  int64         `json:"roles_bytes"`
	Contents   pg.Contents   `json:"contenido"`
	Verified   *Verification `json:"comprobacion,omitempty"`
	Offsite    bool          `json:"replica_externa"`
	Seconds    float64       `json:"segundos"`
}

// Good: cuenta para la retención. Sin comprobar también vale (si no hay clave privada no se puede).
func (m Manifest) Good() bool { return m.Verified == nil || m.Verified.OK }

func (s *Service) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

func (s *Service) log() *slog.Logger {
	if s.Log != nil {
		return s.Log
	}
	return slog.Default()
}

func keyOf(db, stamp, suffix string) string { return prefix + db + "/" + stamp + suffix }

// Ping comprueba que el rol de copias puede entrar en todas las bases.
func (s *Service) Ping(ctx context.Context) error {
	for _, db := range s.Databases {
		if err := pg.Exec(ctx, pg.WithDB(s.DBURL, db), "SELECT 1"); err != nil {
			return err
		}
	}
	return nil
}

// ---------- Hacer copias ----------

// RunResult resume una pasada completa.
type RunResult struct {
	Manifests []Manifest
	Deleted   int
}

// Run copia todas las bases, comprueba cada copia, la replica fuera y poda las viejas.
// Sigue con las demás bases aunque una falle; devuelve todos los errores juntos.
func (s *Service) Run(ctx context.Context) (RunResult, error) {
	var res RunResult
	var errs []error
	stamp := s.now().UTC().Format(stampLayout)
	for _, db := range s.Databases {
		m, err := s.backupOne(ctx, db, stamp)
		if err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", db, err))
			continue
		}
		if s.Identity != "" {
			m, err = s.Verify(ctx, db, m.Stamp)
			if err != nil {
				errs = append(errs, fmt.Errorf("%s: comprobación: %w", db, err))
			}
		}
		if s.Offsite != nil && m.Good() {
			if err := s.replicate(ctx, &m); err != nil {
				errs = append(errs, fmt.Errorf("%s: réplica externa: %w", db, err))
			}
		}
		res.Manifests = append(res.Manifests, m)
		n, err := s.Prune(ctx, db)
		res.Deleted += n
		if err != nil {
			errs = append(errs, fmt.Errorf("%s: retención: %w", db, err))
		}
	}
	return res, errors.Join(errs...)
}

func (s *Service) backupOne(ctx context.Context, db, stamp string) (Manifest, error) {
	start := s.now()
	dbURL := pg.WithDB(s.DBURL, db)
	m := Manifest{
		Format: manifestFormat, Database: db, Stamp: stamp, CreatedAt: start.UTC(),
		DumpKey: keyOf(db, stamp, ".dump.age"), RolesKey: keyOf(db, stamp, ".roles.age"),
	}

	snap, err := pg.TakeSnapshot(ctx, dbURL)
	if err != nil {
		return m, err
	}
	defer snap.Close(ctx)
	m.Server, m.Contents = snap.Server, snap.Contents

	m.DumpSize, m.DumpSHA256, err = s.encryptAndPut(ctx, m.DumpKey, func(w io.Writer) error {
		return pg.Dump(ctx, dbURL, snap.ID, w)
	})
	if err != nil {
		return m, err
	}
	m.RolesSize, _, err = s.encryptAndPut(ctx, m.RolesKey, func(w io.Writer) error {
		return pg.DumpGlobals(ctx, s.DBURL, w)
	})
	if err != nil {
		s.deleteCopy(ctx, m)
		return m, err
	}
	m.Seconds = s.now().Sub(start).Seconds()
	if err := s.putManifest(ctx, m); err != nil {
		s.deleteCopy(ctx, m)
		return m, err
	}
	s.log().Info("copia hecha", "base", db, "marca", stamp, "bytes", m.DumpSize, "tablas", len(m.Contents.Tables),
		"segundos", round(m.Seconds))
	return m, nil
}

// encryptAndPut cifra lo que escriba produce y lo sube por partes, sin pasar por disco.
func (s *Service) encryptAndPut(ctx context.Context, key string, produce func(io.Writer) error) (int64, string, error) {
	pr, pw := io.Pipe()
	go func() {
		enc, err := crypt.Encrypt(pw, s.Recipient)
		if err == nil {
			err = produce(enc)
			if cerr := enc.Close(); err == nil {
				err = cerr
			}
		}
		pw.CloseWithError(err)
	}()
	h := sha256.New()
	counter := &countingReader{r: io.TeeReader(pr, h)}
	if err := s.Store.Put(ctx, key, counter, -1); err != nil {
		pr.CloseWithError(err) // desbloquea al productor si la subida se corta
		_ = s.Store.Delete(ctx, key)
		return 0, "", err
	}
	return counter.n, hex.EncodeToString(h.Sum(nil)), nil
}

func (s *Service) putManifest(ctx context.Context, m Manifest) error {
	b, err := json.MarshalIndent(m, "", "  ")
	if err != nil {
		return err
	}
	return s.Store.Put(ctx, keyOf(m.Database, m.Stamp, ".json"), bytes.NewReader(b), int64(len(b)))
}

func (s *Service) deleteCopy(ctx context.Context, m Manifest) {
	for _, k := range []string{m.DumpKey, m.RolesKey, keyOf(m.Database, m.Stamp, ".json")} {
		if err := s.Store.Delete(ctx, k); err != nil {
			s.log().Warn("no se pudo borrar", "objeto", k, "error", err)
		}
	}
}

func (s *Service) replicate(ctx context.Context, m *Manifest) error {
	for _, o := range []struct {
		key  string
		size int64
	}{{m.DumpKey, m.DumpSize}, {m.RolesKey, m.RolesSize}} {
		r, err := s.Store.Get(ctx, o.key)
		if err != nil {
			return err
		}
		err = s.Offsite.Put(ctx, o.key, r, o.size)
		r.Close()
		if err != nil {
			return err
		}
	}
	m.Offsite = true
	b, _ := json.MarshalIndent(m, "", "  ")
	if err := s.Offsite.Put(ctx, keyOf(m.Database, m.Stamp, ".json"), bytes.NewReader(b), int64(len(b))); err != nil {
		return err
	}
	s.log().Info("réplica externa subida", "base", m.Database, "marca", m.Stamp)
	return s.putManifest(ctx, *m)
}

// ---------- Listar ----------

// List devuelve los manifiestos de una base, del más reciente al más antiguo.
func (s *Service) List(ctx context.Context, db string) ([]Manifest, error) {
	objs, err := s.Store.List(ctx, prefix+db+"/")
	if err != nil {
		return nil, err
	}
	var out []Manifest
	for _, o := range objs {
		if !strings.HasSuffix(o.Key, ".json") {
			continue
		}
		m, err := s.readManifest(ctx, o.Key)
		if err != nil {
			s.log().Warn("manifiesto ilegible", "objeto", o.Key, "error", err)
			continue
		}
		out = append(out, m)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Stamp > out[j].Stamp })
	return out, nil
}

func (s *Service) readManifest(ctx context.Context, key string) (Manifest, error) {
	var m Manifest
	r, err := s.Store.Get(ctx, key)
	if err != nil {
		return m, err
	}
	defer r.Close()
	err = json.NewDecoder(r).Decode(&m)
	return m, err
}

// Find busca una copia por su marca; «ultima» es la más reciente buena.
func (s *Service) Find(ctx context.Context, db, stamp string) (Manifest, error) {
	if stamp == "" || stamp == "ultima" {
		all, err := s.List(ctx, db)
		if err != nil {
			return Manifest{}, err
		}
		for _, m := range all {
			if m.Good() {
				return m, nil
			}
		}
		return Manifest{}, fmt.Errorf("no hay ninguna copia buena de %s", db)
	}
	m, err := s.readManifest(ctx, keyOf(db, stamp, ".json"))
	if errors.Is(err, store.ErrNotFound) {
		return m, fmt.Errorf("no existe la copia %s de %s", stamp, db)
	}
	return m, err
}

// ---------- Comprobar ----------

// Verify restaura una copia en una base temporal y comprueba que tiene lo mismo que el original:
// hash del archivo, que se descifra entero, que pg_restore no da errores y que filas y crónicas cuadran.
// Guarda el resultado en el manifiesto.
func (s *Service) Verify(ctx context.Context, db, stamp string) (Manifest, error) {
	m, err := s.Find(ctx, db, stamp)
	if err != nil {
		return m, err
	}
	if s.Identity == "" {
		return m, errors.New("hace falta la clave privada (BACKUP_AGE_IDENTITY) para comprobar una copia")
	}
	start := s.now()
	problems, err := s.restoreInto(ctx, m, pg.WithDB(s.DBURL, "postgres"), "gms_comprobacion_"+db, true)
	if err != nil {
		problems = append(problems, err.Error())
	}
	m.Verified = &Verification{At: s.now().UTC(), OK: len(problems) == 0, Problems: problems, Seconds: round(s.now().Sub(start).Seconds())}
	if err := s.putManifest(ctx, m); err != nil {
		return m, err
	}
	if !m.Verified.OK {
		s.log().Error("la copia NO se puede restaurar bien", "base", db, "marca", m.Stamp, "problemas", problems)
		return m, fmt.Errorf("la copia %s no pasó la comprobación: %s", m.Stamp, strings.Join(problems, "; "))
	}
	s.log().Info("copia comprobada: se restaura entera y cuadra", "base", db, "marca", m.Stamp,
		"tablas", len(m.Contents.Tables), "segundos", m.Verified.Seconds)
	return m, nil
}

// restoreInto descarga, comprueba el hash, descifra y restaura en target (que se crea de cero).
// Si temporary, la base se borra al terminar.
func (s *Service) restoreInto(ctx context.Context, m Manifest, adminURL, target string, temporary bool) ([]string, error) {
	if err := pg.Exec(ctx, adminURL, "DROP DATABASE IF EXISTS "+pg.Ident(target)+" WITH (FORCE)"); err != nil {
		return nil, err
	}
	if err := pg.Exec(ctx, adminURL, "CREATE DATABASE "+pg.Ident(target)); err != nil {
		return nil, err
	}
	if temporary {
		defer func() {
			// context.Background: hay que limpiar aunque se haya cancelado ctx.
			if err := pg.Exec(context.Background(), adminURL, "DROP DATABASE IF EXISTS "+pg.Ident(target)+" WITH (FORCE)"); err != nil {
				s.log().Warn("no se pudo borrar la base temporal", "base", target, "error", err)
			}
		}()
	}

	r, err := s.Store.Get(ctx, m.DumpKey)
	if err != nil {
		return nil, err
	}
	defer r.Close()
	h := sha256.New()
	counter := &countingReader{r: io.TeeReader(r, h)}
	plain, err := crypt.Decrypt(counter, s.Identity)
	if err != nil {
		return nil, err
	}
	targetURL := pg.WithDB(adminURL, target)
	tracked := &errReader{r: plain}
	if err := pg.Restore(ctx, targetURL, tracked, pg.RestoreOptions{NoOwner: temporary}); err != nil {
		// Si age rechazó un bloque, pg_restore solo ve que el archivo se acaba: la causa real es la otra.
		if tracked.err != nil {
			return nil, fmt.Errorf("la copia está dañada o alterada, no se descifra: %w", tracked.err)
		}
		return nil, err
	}
	var problems []string
	// pg_restore puede no leer los últimos bytes: se termina de leer para comprobar el hash y el
	// último bloque de age (que es el que detecta una copia cortada).
	if _, err := io.Copy(io.Discard, tracked); err != nil {
		problems = append(problems, "el final de la copia no se descifra: "+err.Error())
	}
	if got := hexSum(h); got != m.DumpSHA256 || counter.n != m.DumpSize {
		problems = append(problems, fmt.Sprintf("el archivo no es el que se guardó (SHA-256 %s…, %d bytes; se esperaba %s…, %d bytes)",
			short(got), counter.n, short(m.DumpSHA256), m.DumpSize))
	}
	restored, err := pg.Inspect(ctx, targetURL)
	if err != nil {
		return problems, err
	}
	return append(problems, pg.Diff(m.Contents, restored)...), nil
}

// ---------- Retención ----------

// Prune borra las copias que la política ya no conserva.
func (s *Service) Prune(ctx context.Context, db string) (int, error) {
	all, err := s.List(ctx, db)
	if err != nil {
		return 0, err
	}
	byStamp := map[string]Manifest{}
	var copies []retention.Copy
	for _, m := range all {
		byStamp[m.Stamp] = m
		copies = append(copies, retention.Copy{ID: m.Stamp, At: m.CreatedAt, Good: m.Good()})
	}
	drop := retention.Select(copies, s.Policy, s.now(), s.loc())
	for _, c := range drop {
		m := byStamp[c.ID]
		s.deleteCopy(ctx, m)
		s.log().Info("copia antigua borrada", "base", db, "marca", m.Stamp)
	}
	return len(drop), nil
}

func (s *Service) loc() *time.Location {
	if s.Location != nil {
		return s.Location
	}
	return time.UTC
}

// ---------- Restaurar (desastre) ----------

type RestoreOptions struct {
	// URL de un superusuario del servidor de destino.
	AdminURL string
	// Base de destino; por defecto, la misma que la de origen.
	Target string
}

// Restore recupera una copia en un servidor: primero los roles (y sus contraseñas desde el entorno,
// <ROL>_DB_PASSWORD, p. ej. GMS_APP_DB_PASSWORD), luego la base, con dueños y permisos originales.
// BORRA la base de destino si existe.
func (s *Service) Restore(ctx context.Context, db, stamp string, opts RestoreOptions) (Manifest, error) {
	m, err := s.Find(ctx, db, stamp)
	if err != nil {
		return m, err
	}
	if s.Identity == "" {
		return m, errors.New("hace falta la clave privada (BACKUP_AGE_IDENTITY) para restaurar")
	}
	target := opts.Target
	if target == "" {
		target = db
	}
	admin := pg.WithDB(opts.AdminURL, "postgres")

	roles, err := s.Store.Get(ctx, m.RolesKey)
	if err != nil {
		return m, err
	}
	plainRoles, err := crypt.Decrypt(roles, s.Identity)
	if err != nil {
		roles.Close()
		return m, err
	}
	var rolesSQL bytes.Buffer
	_, err = io.Copy(&rolesSQL, plainRoles)
	roles.Close()
	if err != nil {
		return m, err
	}
	problems, err := pg.ApplyGlobals(ctx, admin, bytes.NewReader(rolesSQL.Bytes()))
	if err != nil {
		return m, err
	}
	for _, p := range problems {
		s.log().Warn("aviso al crear los roles", "detalle", p)
	}
	for _, role := range loginRoles(rolesSQL.String()) {
		env := strings.ToUpper(role) + "_DB_PASSWORD"
		if pw := os.Getenv(env); pw != "" {
			if err := pg.Exec(ctx, admin, "ALTER ROLE "+pg.Ident(role)+" PASSWORD "+pg.Literal(pw)); err != nil {
				return m, err
			}
			s.log().Info("contraseña del rol fijada", "rol", role, "desde", env)
		}
	}

	diffs, err := s.restoreInto(ctx, m, admin, target, false)
	if err != nil {
		return m, err
	}
	if len(diffs) > 0 {
		return m, fmt.Errorf("la base se restauró pero no cuadra con la copia: %s", strings.Join(diffs, "; "))
	}
	s.log().Info("base restaurada y comprobada", "base", target, "copia", m.Stamp, "tablas", len(m.Contents.Tables))
	return m, nil
}

// loginRoles saca de la salida de pg_dumpall los roles que pueden iniciar sesión.
func loginRoles(sql string) []string {
	var out []string
	for _, line := range strings.Split(sql, "\n") {
		// ALTER ROLE gms_app WITH NOSUPERUSER INHERIT NOCREATEROLE NOCREATEDB LOGIN NOREPLICATION NOBYPASSRLS;
		if !strings.HasPrefix(line, "ALTER ROLE ") || !strings.Contains(line, " LOGIN") {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) >= 3 {
			out = append(out, strings.Trim(fields[2], `"`))
		}
	}
	return out
}

// ---------- utilidades ----------

type countingReader struct {
	r io.Reader
	n int64
}

func (c *countingReader) Read(p []byte) (int, error) {
	n, err := c.r.Read(p)
	c.n += int64(n)
	return n, err
}

// errReader recuerda el primer error de lectura (distinto de EOF).
type errReader struct {
	r   io.Reader
	err error
}

func (e *errReader) Read(p []byte) (int, error) {
	n, err := e.r.Read(p)
	if err != nil && err != io.EOF && e.err == nil {
		e.err = err
	}
	return n, err
}

func hexSum(h hash.Hash) string { return hex.EncodeToString(h.Sum(nil)) }

func short(s string) string {
	if len(s) > 12 {
		return s[:12]
	}
	return s
}

func round(x float64) float64 { return float64(int(x*10+0.5)) / 10 }
