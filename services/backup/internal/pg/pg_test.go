package pg

import (
	"slices"
	"strings"
	"testing"
)

func TestDiff(t *testing.T) {
	want := Contents{
		Tables:     map[string]int64{"public.games": 10, "public.audit_log": 5},
		AuditHeads: map[string]string{"a": "5:abc"},
	}
	if d := Diff(want, want); len(d) != 0 {
		t.Fatalf("iguales y con diferencias: %v", d)
	}
	got := Contents{
		Tables:     map[string]int64{"public.games": 9, "public.extra": 1},
		AuditHeads: map[string]string{"a": "4:zzz"},
	}
	d := strings.Join(Diff(want, got), "\n")
	for _, frag := range []string{"public.games: 10 filas", "falta la tabla public.audit_log", "sobra la tabla public.extra", "crónica del estudio a"} {
		if !strings.Contains(d, frag) {
			t.Errorf("falta %q en:\n%s", frag, d)
		}
	}
}

func TestPasswordGoesThroughEnvironmentNotArguments(t *testing.T) {
	conn, env := cmdTarget("postgresql://gms_backup:s3cr%40to@postgres:5432/gms?sslmode=disable")
	if strings.Contains(conn, "s3cr") {
		t.Fatalf("la contraseña aparece en la línea de órdenes: %s", conn)
	}
	if conn != "postgresql://gms_backup@postgres:5432/gms?sslmode=disable" {
		t.Fatalf("URL inesperada: %s", conn)
	}
	if !slices.Contains(env, "PGPASSWORD=s3cr@to") {
		t.Fatal("la contraseña no se pasó por PGPASSWORD")
	}
}

func TestWithDBAndDescribe(t *testing.T) {
	u := "postgresql://u:clave@h:5432/postgres?sslmode=disable"
	if got := WithDB(u, "keycloak"); got != "postgresql://u:clave@h:5432/keycloak?sslmode=disable" {
		t.Fatal(got)
	}
	if got := Describe(u); strings.Contains(got, "clave") {
		t.Fatalf("Describe muestra la contraseña: %s", got)
	}
}

func TestQuoting(t *testing.T) {
	if Ident(`gms"x`) != `"gms""x"` || Literal("o'clock") != "'o''clock'" {
		t.Fatal("comillas mal puestas")
	}
}
