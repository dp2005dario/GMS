package agg

import "testing"

func TestMinuteComesFromServerTime(t *testing.T) {
	m, err := Minute("1764806400000-3") // 2025-12-04 00:00:00 UTC
	if err != nil || m != "202512040000" {
		t.Fatalf("minuto = %q, %v", m, err)
	}
}

func TestApplyPerf(t *testing.T) {
	u, err := Apply("1764806460000-0", map[string]any{"g": "game", "e": "prod", "t": "perf", "sess": "s1", "v": "42.5"})
	if err != nil {
		t.Fatal(err)
	}
	if u.Counters != "gms:tm:game:prod:202512040001" || u.Sessions != "gms:tp:game:prod:202512040001" {
		t.Fatalf("claves = %s %s", u.Counters, u.Sessions)
	}
	if u.Incr["events"] != 1 || u.Incr["type:perf"] != 1 || u.Incr["fps_30_55"] != 1 || u.IncrFloat["sum:perf"] != 42.5 {
		t.Fatalf("incrementos = %+v %+v", u.Incr, u.IncrFloat)
	}
}

func TestApplyRejectsIncompleteEvents(t *testing.T) {
	if _, err := Apply("1-0", map[string]any{"g": "game", "t": "x"}); err == nil {
		t.Fatal("sin entorno debería fallar")
	}
}
