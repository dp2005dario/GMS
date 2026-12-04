package schedule

import (
	"testing"
	"time"
)

var madrid, _ = time.LoadLocation("Europe/Madrid")

func at(y int, mo time.Month, d, h, mi int) time.Time {
	return time.Date(y, mo, d, h, mi, 0, 0, madrid)
}

func TestNext(t *testing.T) {
	s, err := Parse("03:30", madrid)
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct{ now, want time.Time }{
		{at(2026, 12, 4, 1, 0), at(2026, 12, 4, 3, 30)},
		{at(2026, 12, 4, 3, 30), at(2026, 12, 5, 3, 30)}, // justo a la hora: la siguiente
		{at(2026, 12, 4, 23, 59), at(2026, 12, 5, 3, 30)},
		{at(2026, 12, 31, 12, 0), at(2027, 1, 1, 3, 30)},
	}
	for _, c := range cases {
		if got := s.Next(c.now); !got.Equal(c.want) {
			t.Errorf("Next(%v) = %v, se esperaba %v", c.now, got, c.want)
		}
	}
}

func TestNextAcrossDaylightSaving(t *testing.T) {
	s, _ := Parse("03:30", madrid)
	// 29-03-2026: en Madrid se pasa de 02:00 a 03:00. Las 03:30 existen y son 01:30 UTC.
	got := s.Next(at(2026, 3, 28, 12, 0))
	if got.UTC() != time.Date(2026, 3, 29, 1, 30, 0, 0, time.UTC) {
		t.Fatalf("cambio a horario de verano: %v", got.UTC())
	}
	// 25-10-2026: de 03:00 se vuelve a 02:00. Las 03:30 son 02:30 UTC.
	got = s.Next(at(2026, 10, 24, 12, 0))
	if got.UTC() != time.Date(2026, 10, 25, 2, 30, 0, 0, time.UTC) {
		t.Fatalf("cambio a horario de invierno: %v", got.UTC())
	}
}

func TestDue(t *testing.T) {
	s, _ := Parse("03:30", madrid)
	now := at(2026, 12, 4, 10, 0)
	if s.Due(at(2026, 12, 4, 3, 31), now) {
		t.Error("ya hay copia de hoy: no toca")
	}
	if !s.Due(at(2026, 12, 3, 3, 31), now) {
		t.Error("la última es de ayer y ya pasaron las 03:30 de hoy: toca")
	}
	if s.Due(at(2026, 12, 3, 3, 31), at(2026, 12, 4, 2, 0)) {
		t.Error("aún no son las 03:30 de hoy y la de ayer vale")
	}
	if !s.Due(time.Time{}, now) {
		t.Error("sin ninguna copia: toca")
	}
}

func TestParseRejectsBadTimes(t *testing.T) {
	for _, bad := range []string{"", "25:00", "03:60", "tres"} {
		if _, err := Parse(bad, madrid); err == nil {
			t.Errorf("%q debería ser inválida", bad)
		}
	}
}
