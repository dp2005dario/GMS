package backup

// Prueba de punta a punta con un PostgreSQL de verdad y las herramientas pg_dump/pg_restore/psql.
// Se activa con GMS_TEST_PG_ADMIN=postgresql://superusuario:clave@host:5432 (mira README del servicio).

import (
	"bytes"
	"context"
	"crypto/md5"
	"encoding/hex"
	"net/url"
	"os"
	"os/exec"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/dp2005dario/GMS/services/backup/internal/crypt"
	"github.com/dp2005dario/GMS/services/backup/internal/pg"
	"github.com/dp2005dario/GMS/services/backup/internal/retention"
	"github.com/dp2005dario/GMS/services/backup/internal/store"
)

const (
	srcDB      = "gms_bk_test_src"
	restoredDB = "gms_bk_test_restaurada"
	appRole    = "gms_bk_test_app"
	backupRole = "gms_bk_test_backup"
	backupPass = "clave-de-prueba"
)

func testRecipient(t *testing.T) string {
	t.Helper()
	_, r, err := crypt.GenerateKey()
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func adminURL(t *testing.T) string {
	t.Helper()
	u := os.Getenv("GMS_TEST_PG_ADMIN")
	if u == "" {
		t.Skip("GMS_TEST_PG_ADMIN no está definida: se omite la prueba con PostgreSQL")
	}
	for _, tool := range []string{"pg_dump", "pg_dumpall", "pg_restore", "psql"} {
		if _, err := exec.LookPath(tool); err != nil {
			t.Fatalf("falta %s en el PATH", tool)
		}
	}
	return u
}

func mustExec(t *testing.T, dbURL string, sqls ...string) {
	t.Helper()
	for _, s := range sqls {
		if err := pg.Exec(context.Background(), dbURL, s); err != nil {
			t.Fatalf("%s: %v", s, err)
		}
	}
}

func cleanup(admin string) {
	ctx := context.Background()
	a := pg.WithDB(admin, "postgres")
	for _, db := range []string{srcDB, restoredDB, "gms_comprobacion_" + srcDB} {
		_ = pg.Exec(ctx, a, "DROP DATABASE IF EXISTS "+db+" WITH (FORCE)")
	}
	_ = pg.Exec(ctx, a, "DROP ROLE IF EXISTS "+backupRole)
	_ = pg.Exec(ctx, a, "DROP ROLE IF EXISTS "+appRole)
}

// Base parecida a la de GMS: RLS forzado, un rol de aplicación con permisos y una crónica encadenada.
func seed(t *testing.T, admin string) {
	cleanup(admin)
	a := pg.WithDB(admin, "postgres")
	mustExec(t, a,
		"CREATE DATABASE "+srcDB,
		"CREATE ROLE "+appRole+" LOGIN",
		"CREATE ROLE "+backupRole+" LOGIN PASSWORD '"+backupPass+"' BYPASSRLS CREATEDB",
		"GRANT pg_read_all_data TO "+backupRole,
	)
	// Una extensión que solo crea un superusuario, como pgvector en GMS: la plantilla de las bases nuevas
	// la trae (lo hace la migración 0010) y su comentario no debe romper la restauración de comprobación.
	mustExec(t, pg.WithDB(admin, "template1"), "CREATE EXTENSION IF NOT EXISTS pg_stat_statements")
	src := pg.WithDB(admin, srcDB)
	mustExec(t, src,
		`CREATE EXTENSION IF NOT EXISTS pg_stat_statements`,
		`CREATE TABLE studios (id uuid PRIMARY KEY, name text NOT NULL)`,
		`CREATE TABLE audit_log (studio_id uuid REFERENCES studios, seq bigint, hash text, PRIMARY KEY (studio_id, seq))`,
		`CREATE TABLE games (id serial PRIMARY KEY, studio_id uuid REFERENCES studios, title text)`,
		`ALTER TABLE games ENABLE ROW LEVEL SECURITY`,
		`ALTER TABLE games FORCE ROW LEVEL SECURITY`,
		`CREATE POLICY tenant ON games TO `+appRole+` USING (studio_id = nullif(current_setting('app.studio_id', true), '')::uuid)`,
		`GRANT SELECT, INSERT ON studios, games, audit_log TO `+appRole,
		`INSERT INTO studios VALUES ('00000000-0000-0000-0000-00000000000a', 'Estudio Cronos'),
		                            ('00000000-0000-0000-0000-00000000000b', 'Ñandú Games')`,
		`INSERT INTO games (studio_id, title) SELECT '00000000-0000-0000-0000-00000000000a', 'Juego ' || g FROM generate_series(1, 500) g`,
		`INSERT INTO games (studio_id, title) VALUES ('00000000-0000-0000-0000-00000000000b', 'Cripta 🗝')`,
		`INSERT INTO audit_log SELECT '00000000-0000-0000-0000-00000000000a', g, md5(g::text) FROM generate_series(1, 40) g`,
		`INSERT INTO audit_log VALUES ('00000000-0000-0000-0000-00000000000b', 1, 'cabeza-b')`,
	)
}

// backupURL: la misma conexión que la de administración, pero con el rol de copias.
func backupURL(t *testing.T, admin string) string {
	t.Helper()
	u, err := url.Parse(admin)
	if err != nil {
		t.Fatal(err)
	}
	u.User = url.UserPassword(backupRole, backupPass)
	return u.String()
}

func TestBackupVerifyTamperAndRestore(t *testing.T) {
	admin := adminURL(t)
	seed(t, admin)
	t.Cleanup(func() { cleanup(admin) })
	ctx := context.Background()

	identity, recipient, _ := crypt.GenerateKey()
	st := store.NewMemory()
	svc := &Service{
		DBURL:     backupURL(t, admin),
		Databases: []string{srcDB},
		Recipient: recipient,
		Identity:  identity,
		Store:     st,
		Policy:    retention.Policy{Daily: 7, Weekly: 4, Monthly: 6},
	}

	// 1 · Copia + comprobación automática.
	res, err := svc.Run(ctx)
	if err != nil {
		t.Fatal(err)
	}
	m := res.Manifests[0]
	if m.Verified == nil || !m.Verified.OK {
		t.Fatalf("la copia recién hecha debería pasar la comprobación: %+v", m.Verified)
	}
	// El rol de copias se salta RLS: ve los 501 juegos aunque la tabla tenga FORCE ROW LEVEL SECURITY.
	if m.Contents.Tables["public.games"] != 501 || m.Contents.Tables["public.audit_log"] != 41 {
		t.Fatalf("recuentos inesperados: %v", m.Contents.Tables)
	}
	if m.Contents.AuditHeads["00000000-0000-0000-0000-00000000000a"] != "40:"+md5hex("40") {
		t.Fatalf("cabeza de la crónica inesperada: %v", m.Contents.AuditHeads)
	}
	dump := st.Objects[m.DumpKey]
	if bytes.Contains(dump, []byte("Estudio Cronos")) || bytes.Contains(dump, []byte("PGDMP")) {
		t.Fatal("el volcado se guardó sin cifrar")
	}
	if !strings.HasPrefix(string(dump), "age-encryption.org/v1") {
		t.Fatal("el volcado no tiene formato age")
	}

	// 2 · Una copia alterada se detecta (un bit en mitad del archivo).
	tampered := append([]byte(nil), dump...)
	tampered[len(tampered)/2] ^= 0x01
	st.Objects[m.DumpKey] = tampered
	if _, err := svc.Verify(ctx, srcDB, m.Stamp); err == nil || !strings.Contains(err.Error(), "dañada o alterada") {
		t.Fatalf("una copia alterada debe fallar diciendo por qué, llegó: %v", err)
	}
	bad, _ := svc.Find(ctx, srcDB, m.Stamp)
	if bad.Verified == nil || bad.Verified.OK {
		t.Fatal("el manifiesto debería registrar la comprobación fallida")
	}
	if _, err := svc.Find(ctx, srcDB, "ultima"); err == nil {
		t.Fatal("una copia que falló no puede ser «la última buena»")
	}
	st.Objects[m.DumpKey] = dump
	if _, err := svc.Verify(ctx, srcDB, m.Stamp); err != nil {
		t.Fatalf("restaurado el archivo original, debería volver a pasar: %v", err)
	}

	// 3 · Recuperación de desastre en otra base, como superusuario, conservando dueños, permisos y RLS.
	restored, err := svc.Restore(ctx, srcDB, "ultima", RestoreOptions{AdminURL: admin, Target: restoredDB})
	if err != nil {
		t.Fatal(err)
	}
	if restored.Stamp != m.Stamp {
		t.Fatal("se restauró otra copia")
	}
	conn, err := pgx.Connect(ctx, pg.WithDB(admin, restoredDB))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)
	var canInsert, forced bool
	var title string
	if err := conn.QueryRow(ctx, `SELECT has_table_privilege($1, 'games', 'INSERT'),
		(SELECT relforcerowsecurity FROM pg_class WHERE relname = 'games'),
		(SELECT title FROM games WHERE studio_id = '00000000-0000-0000-0000-00000000000b')`, appRole).
		Scan(&canInsert, &forced, &title); err != nil {
		t.Fatal(err)
	}
	if !canInsert || !forced || title != "Cripta 🗝" {
		t.Fatalf("permisos, RLS o texto no restaurados: insert=%v forzado=%v título=%q", canInsert, forced, title)
	}
}

// pg_dump con --snapshot ve exactamente lo que se contó, aunque entren filas mientras tanto.
func TestSnapshotIsConsistentWithConcurrentWrites(t *testing.T) {
	admin := adminURL(t)
	seed(t, admin)
	t.Cleanup(func() { cleanup(admin) })
	ctx := context.Background()
	src := pg.WithDB(backupURL(t, admin), srcDB)

	snap, err := pg.TakeSnapshot(ctx, src)
	if err != nil {
		t.Fatal(err)
	}
	defer snap.Close(ctx)
	// Llegan escrituras DESPUÉS de contar y ANTES de volcar.
	mustExec(t, pg.WithDB(admin, srcDB),
		`INSERT INTO games (studio_id, title) SELECT '00000000-0000-0000-0000-00000000000a', 'tarde' FROM generate_series(1, 25)`)

	var buf bytes.Buffer
	if err := pg.Dump(ctx, src, snap.ID, &buf); err != nil {
		t.Fatal(err)
	}
	mustExec(t, pg.WithDB(admin, "postgres"), "CREATE DATABASE "+restoredDB)
	if err := pg.Restore(ctx, pg.WithDB(admin, restoredDB), &buf, pg.RestoreOptions{NoOwner: true}); err != nil {
		t.Fatal(err)
	}
	got, err := pg.Inspect(ctx, pg.WithDB(admin, restoredDB))
	if err != nil {
		t.Fatal(err)
	}
	if d := pg.Diff(snap.Contents, got); len(d) > 0 {
		t.Fatalf("el volcado no coincide con la instantánea: %v", d)
	}
	if got.Tables["public.games"] != 501 {
		t.Fatalf("las 25 filas posteriores no deberían estar en la copia: %d", got.Tables["public.games"])
	}
}

func md5hex(s string) string {
	sum := md5.Sum([]byte(s))
	return hex.EncodeToString(sum[:])
}
