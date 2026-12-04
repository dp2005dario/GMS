package backup

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/dp2005dario/GMS/services/backup/internal/retention"
	"github.com/dp2005dario/GMS/services/backup/internal/store"
)

func putFakeCopy(t *testing.T, st *store.Memory, db string, at time.Time, verified *Verification) Manifest {
	t.Helper()
	stamp := at.UTC().Format(stampLayout)
	m := Manifest{Format: manifestFormat, Database: db, Stamp: stamp, CreatedAt: at.UTC(),
		DumpKey: keyOf(db, stamp, ".dump.age"), RolesKey: keyOf(db, stamp, ".roles.age"), Verified: verified}
	ctx := context.Background()
	_ = st.Put(ctx, m.DumpKey, strings.NewReader("volcado"), -1)
	_ = st.Put(ctx, m.RolesKey, strings.NewReader("roles"), -1)
	b, _ := json.Marshal(m)
	_ = st.Put(ctx, keyOf(db, stamp, ".json"), bytes.NewReader(b), -1)
	return m
}

func TestPruneDeletesAllThreeObjectsOfOldCopies(t *testing.T) {
	st := store.NewMemory()
	now := time.Date(2026, 12, 4, 12, 0, 0, 0, time.UTC)
	for i := 0; i < 10; i++ {
		putFakeCopy(t, st, "gms", now.AddDate(0, 0, -i), &Verification{OK: true})
	}
	putFakeCopy(t, st, "keycloak", now.AddDate(0, 0, -30), nil) // otra base: no se toca

	svc := &Service{Store: st, Policy: retention.Policy{Daily: 3}, Now: func() time.Time { return now }}
	n, err := svc.Prune(context.Background(), "gms")
	if err != nil {
		t.Fatal(err)
	}
	if n != 7 {
		t.Fatalf("se esperaban 7 copias borradas, se borraron %d", n)
	}
	left, _ := st.List(context.Background(), "postgres/gms/")
	if len(left) != 3*3 {
		t.Fatalf("deberían quedar 3 copias × 3 objetos, quedan %d objetos", len(left))
	}
	if other, _ := st.List(context.Background(), "postgres/keycloak/"); len(other) != 3 {
		t.Fatal("la retención de una base no puede tocar las copias de otra")
	}
}

func TestFindLatestSkipsFailedCopies(t *testing.T) {
	st := store.NewMemory()
	now := time.Date(2026, 12, 4, 12, 0, 0, 0, time.UTC)
	good := putFakeCopy(t, st, "gms", now.Add(-48*time.Hour), &Verification{OK: true})
	putFakeCopy(t, st, "gms", now.Add(-24*time.Hour), &Verification{OK: false, Problems: []string{"x"}})
	svc := &Service{Store: st}

	m, err := svc.Find(context.Background(), "gms", "ultima")
	if err != nil {
		t.Fatal(err)
	}
	if m.Stamp != good.Stamp {
		t.Fatalf("«ultima» debe ser la más reciente BUENA (%s), no %s", good.Stamp, m.Stamp)
	}
	if _, err := svc.Find(context.Background(), "gms", "20200101T000000Z"); err == nil || !strings.Contains(err.Error(), "no existe") {
		t.Fatalf("se esperaba «no existe», llegó %v", err)
	}
}

func TestLoginRoles(t *testing.T) {
	sql := `CREATE ROLE gms;
ALTER ROLE gms WITH SUPERUSER INHERIT CREATEROLE CREATEDB LOGIN REPLICATION BYPASSRLS;
CREATE ROLE gms_app;
ALTER ROLE gms_app WITH NOSUPERUSER INHERIT NOCREATEROLE NOCREATEDB LOGIN NOREPLICATION NOBYPASSRLS;
CREATE ROLE lector;
ALTER ROLE lector WITH NOSUPERUSER INHERIT NOCREATEROLE NOCREATEDB NOLOGIN NOREPLICATION NOBYPASSRLS;
ALTER ROLE "Raro" WITH LOGIN;`
	got := fmt.Sprint(loginRoles(sql))
	if got != "[gms gms_app Raro]" {
		t.Fatalf("roles con LOGIN: %s", got)
	}
}

// Una subida que falla a medias no deja objetos sueltos ni bloquea al productor.
func TestEncryptAndPutCleansUpOnUploadError(t *testing.T) {
	st := &failingStore{Memory: store.NewMemory()}
	svc := &Service{Store: st, Recipient: testRecipient(t)}
	done := make(chan error, 1)
	go func() {
		_, _, err := svc.encryptAndPut(context.Background(), "postgres/gms/x.dump.age", func(w io.Writer) error {
			_, err := w.Write(bytes.Repeat([]byte("a"), 10<<20)) // más de lo que lee la subida
			return err
		})
		done <- err
	}()
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("se esperaba el error de la subida")
		}
	case <-time.After(10 * time.Second):
		t.Fatal("el productor se quedó bloqueado")
	}
	if len(st.Objects) != 0 {
		t.Fatal("quedó un objeto a medias")
	}
}

type failingStore struct{ *store.Memory }

func (f *failingStore) Put(_ context.Context, _ string, r io.Reader, _ int64) error {
	_, _ = io.ReadFull(r, make([]byte, 1000))
	return fmt.Errorf("conexión cortada")
}
