// Package pg habla con PostgreSQL: instantáneas, recuentos y las herramientas pg_dump / pg_restore / psql.
package pg

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/exec"
	"strings"

	"github.com/jackc/pgx/v5"
)

// Contents es lo que se compara entre la base original y la restaurada.
type Contents struct {
	// Filas de cada tabla («esquema.tabla»).
	Tables map[string]int64 `json:"tablas"`
	// Última entrada de la crónica de cada estudio («seq:hash»). La crónica está encadenada:
	// si la cabeza coincide, coincide toda la cadena que la precede.
	AuditHeads map[string]string `json:"cabezas_cronica,omitempty"`
}

// Snapshot es una transacción abierta cuya instantánea comparte pg_dump.
type Snapshot struct {
	ID       string
	Contents Contents
	Server   string
	conn     *pgx.Conn
	tx       pgx.Tx
}

// Close termina la transacción: hay que llamarlo DESPUÉS de que pg_dump acabe.
func (s *Snapshot) Close(ctx context.Context) {
	_ = s.tx.Rollback(ctx)
	_ = s.conn.Close(ctx)
}

// TakeSnapshot abre una transacción REPEATABLE READ, exporta su instantánea y cuenta las filas dentro.
// pg_dump --snapshot=<ID> verá exactamente los mismos datos, aunque la API siga escribiendo.
func TakeSnapshot(ctx context.Context, dbURL string) (*Snapshot, error) {
	conn, err := pgx.Connect(ctx, dbURL)
	if err != nil {
		return nil, fmt.Errorf("no se pudo conectar a %s: %w", Describe(dbURL), err)
	}
	tx, err := conn.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		conn.Close(ctx)
		return nil, err
	}
	s := &Snapshot{conn: conn, tx: tx}
	if err := tx.QueryRow(ctx, "SELECT pg_export_snapshot(), current_setting('server_version')").Scan(&s.ID, &s.Server); err != nil {
		s.Close(ctx)
		return nil, err
	}
	if s.Contents, err = inspect(ctx, tx); err != nil {
		s.Close(ctx)
		return nil, err
	}
	return s, nil
}

// Inspect cuenta las filas de una base (la restaurada, para compararla con la original).
func Inspect(ctx context.Context, dbURL string) (Contents, error) {
	conn, err := pgx.Connect(ctx, dbURL)
	if err != nil {
		return Contents{}, fmt.Errorf("no se pudo conectar a %s: %w", Describe(dbURL), err)
	}
	defer conn.Close(ctx)
	return inspect(ctx, conn)
}

type querier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

func inspect(ctx context.Context, q querier) (Contents, error) {
	c := Contents{Tables: map[string]int64{}}
	rows, err := q.Query(ctx, `
		SELECT schemaname, tablename FROM pg_tables
		WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
		ORDER BY 1, 2`)
	if err != nil {
		return c, err
	}
	names, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) ([2]string, error) {
		var n [2]string
		err := r.Scan(&n[0], &n[1])
		return n, err
	})
	if err != nil {
		return c, err
	}
	for _, n := range names {
		var count int64
		if err := q.QueryRow(ctx, "SELECT count(*) FROM "+pgx.Identifier{n[0], n[1]}.Sanitize()).Scan(&count); err != nil {
			return c, fmt.Errorf("no se pudieron contar las filas de %s.%s: %w", n[0], n[1], err)
		}
		c.Tables[n[0]+"."+n[1]] = count
	}

	if _, ok := c.Tables["public.audit_log"]; ok {
		rows, err := q.Query(ctx, `
			SELECT DISTINCT ON (studio_id) studio_id::text, seq || ':' || hash
			FROM audit_log ORDER BY studio_id, seq DESC`)
		if err != nil {
			return c, err
		}
		c.AuditHeads = map[string]string{}
		for rows.Next() {
			var studio, head string
			if err := rows.Scan(&studio, &head); err != nil {
				return c, err
			}
			c.AuditHeads[studio] = head
		}
		if err := rows.Err(); err != nil {
			return c, err
		}
	}
	return c, nil
}

// Diff describe en qué difieren dos contenidos (vacío si son iguales).
func Diff(want, got Contents) []string {
	var out []string
	for t, n := range want.Tables {
		if m, ok := got.Tables[t]; !ok {
			out = append(out, fmt.Sprintf("falta la tabla %s", t))
		} else if m != n {
			out = append(out, fmt.Sprintf("%s: %d filas en la copia, %d restauradas", t, n, m))
		}
	}
	for t := range got.Tables {
		if _, ok := want.Tables[t]; !ok {
			out = append(out, fmt.Sprintf("sobra la tabla %s", t))
		}
	}
	for studio, h := range want.AuditHeads {
		if got.AuditHeads[studio] != h {
			out = append(out, fmt.Sprintf("la crónica del estudio %s no termina igual (%s ≠ %s)", studio, h, got.AuditHeads[studio]))
		}
	}
	if len(got.AuditHeads) > len(want.AuditHeads) {
		out = append(out, "la copia restaurada tiene crónicas de más")
	}
	return out
}

// ---------- Herramientas de PostgreSQL ----------

// Dump escribe la base en formato personalizado (comprimido, permite restaurar por partes).
func Dump(ctx context.Context, dbURL, snapshot string, w io.Writer) error {
	args := []string{"--format=custom", "--compress=6", "--no-sync"}
	if snapshot != "" {
		args = append(args, "--snapshot="+snapshot)
	}
	return run(ctx, "pg_dump", dbURL, args, nil, w)
}

// DumpGlobals escribe los roles (sin contraseñas: esas salen de las variables de entorno al restaurar).
func DumpGlobals(ctx context.Context, dbURL string, w io.Writer) error {
	return run(ctx, "pg_dumpall", WithDB(dbURL, "postgres"), []string{"--globals-only", "--no-role-passwords"}, nil, w)
}

type RestoreOptions struct {
	// Para la comprobación en una base temporal: los objetos pasan a ser del rol que restaura y no se
	// restauran los comentarios (el de una extensión, como pgvector, exige ser su dueño; la comprobación
	// compara datos, no comentarios). Las extensiones las trae la plantilla (template1, ver migración 0010).
	NoOwner bool
}

// Restore aplica un volcado en formato personalizado. Todo o nada: una sola transacción.
func Restore(ctx context.Context, dbURL string, r io.Reader, opts RestoreOptions) error {
	args := []string{"--exit-on-error", "--single-transaction"}
	if opts.NoOwner {
		args = append(args, "--no-owner", "--no-privileges", "--no-comments")
	}
	return run(ctx, "pg_restore", dbURL, args, r, io.Discard)
}

// ApplyGlobals ejecuta el SQL de los roles. Los que ya existen dan error «already exists»: se ignoran.
// Devuelve los errores que no son de ese tipo, para mostrarlos.
func ApplyGlobals(ctx context.Context, adminURL string, r io.Reader) ([]string, error) {
	var stderr bytes.Buffer
	conn, env := cmdTarget(WithDB(adminURL, "postgres"))
	cmd := exec.CommandContext(ctx, "psql", "--no-psqlrc", "--quiet", "--dbname="+conn, "--file=-")
	cmd.Env, cmd.Stdin, cmd.Stdout, cmd.Stderr = env, r, io.Discard, &stderr
	if err := cmd.Run(); err != nil {
		return nil, fmt.Errorf("psql: %w: %s", err, strings.TrimSpace(stderr.String()))
	}
	var problems []string
	for _, line := range strings.Split(stderr.String(), "\n") {
		if strings.Contains(line, "ERROR") && !strings.Contains(line, "already exists") {
			problems = append(problems, strings.TrimSpace(line))
		}
	}
	return problems, nil
}

// Exec ejecuta una sentencia suelta (crear y borrar bases, contraseñas).
func Exec(ctx context.Context, dbURL, sql string) error {
	conn, err := pgx.Connect(ctx, dbURL)
	if err != nil {
		return fmt.Errorf("no se pudo conectar a %s: %w", Describe(dbURL), err)
	}
	defer conn.Close(ctx)
	_, err = conn.Exec(ctx, sql)
	return err
}

// Ident pone comillas a un nombre de base o de rol.
func Ident(name string) string { return pgx.Identifier{name}.Sanitize() }

// Literal pone comillas a un texto.
func Literal(s string) string { return "'" + strings.ReplaceAll(s, "'", "''") + "'" }

func run(ctx context.Context, tool, dbURL string, args []string, stdin io.Reader, stdout io.Writer) error {
	var stderr bytes.Buffer
	conn, env := cmdTarget(dbURL)
	cmd := exec.CommandContext(ctx, tool, append(args, "--dbname="+conn)...)
	cmd.Env, cmd.Stdin, cmd.Stdout, cmd.Stderr = env, stdin, stdout, &stderr
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if len(msg) > 2000 {
			msg = msg[:2000] + "…"
		}
		return fmt.Errorf("%s falló (%w): %s", tool, err, msg)
	}
	return nil
}

// cmdTarget quita la contraseña de la URL y la pasa por PGPASSWORD: en la línea de órdenes
// la vería cualquiera con `ps`.
func cmdTarget(dbURL string) (string, []string) {
	env := os.Environ()
	u, err := url.Parse(dbURL)
	if err != nil || u.User == nil {
		return dbURL, env
	}
	if pw, ok := u.User.Password(); ok {
		env = append(env, "PGPASSWORD="+pw)
		u.User = url.User(u.User.Username())
	}
	return u.String(), env
}

// WithDB cambia la base de datos de una URL de conexión.
func WithDB(dbURL, db string) string {
	u, err := url.Parse(dbURL)
	if err != nil {
		return dbURL
	}
	u.Path = "/" + db
	return u.String()
}

// Describe muestra una URL sin la contraseña, para los mensajes.
func Describe(dbURL string) string {
	u, err := url.Parse(dbURL)
	if err != nil {
		return "(URL no válida)"
	}
	return u.Redacted()
}
