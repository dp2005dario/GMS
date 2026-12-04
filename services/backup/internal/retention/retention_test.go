package retention

import (
	"fmt"
	"testing"
	"time"
)

var madrid, _ = time.LoadLocation("Europe/Madrid")

func ids(cs []Copy) map[string]bool {
	m := map[string]bool{}
	for _, c := range cs {
		m[c.ID] = true
	}
	return m
}

// Una copia diaria a las 03:30 durante un año.
func dailyCopies(end time.Time, days int) []Copy {
	var cs []Copy
	for i := 0; i < days; i++ {
		at := end.AddDate(0, 0, -i)
		cs = append(cs, Copy{ID: at.Format("2006-01-02"), At: at, Good: true})
	}
	return cs
}

func TestOneYearOfDailyCopies(t *testing.T) {
	end := time.Date(2026, 12, 4, 3, 30, 0, 0, madrid) // viernes
	copies := dailyCopies(end, 365)
	drop := Select(copies, Policy{Daily: 7, Weekly: 4, Monthly: 6}, end, madrid)

	kept := []string{}
	dropped := ids(drop)
	for _, c := range copies {
		if !dropped[c.ID] {
			kept = append(kept, c.ID)
		}
	}
	want := []string{
		// 7 días
		"2026-12-04", "2026-12-03", "2026-12-02", "2026-12-01", "2026-11-30", "2026-11-29", "2026-11-28",
		// semanas ISO: la actual ya está; las tres anteriores acaban en domingo
		"2026-11-22", "2026-11-15",
		// meses: diciembre ya está; el último día de cada mes anterior
		"2026-10-31", "2026-09-30", "2026-08-31", "2026-07-31",
	}
	// 2026-11-29 es domingo (semana 48) y 2026-11-30 es el último día de noviembre: ya están por los diarios.
	if fmt.Sprint(kept) != fmt.Sprint(want) {
		t.Fatalf("se conservan\n%v\nse esperaba\n%v", kept, want)
	}
}

func TestFewCopiesAreAllKept(t *testing.T) {
	end := time.Date(2026, 12, 4, 3, 30, 0, 0, madrid)
	if drop := Select(dailyCopies(end, 3), Policy{7, 4, 6}, end, madrid); len(drop) != 0 {
		t.Fatalf("no debería borrarse nada, se borran %v", drop)
	}
}

func TestSeveralCopiesSameDayKeepsNewest(t *testing.T) {
	day := time.Date(2026, 12, 4, 0, 0, 0, 0, madrid)
	cs := []Copy{
		{ID: "manana", At: day.Add(3 * time.Hour), Good: true},
		{ID: "tarde", At: day.Add(15 * time.Hour), Good: true},
	}
	drop := Select(cs, Policy{1, 0, 0}, day.Add(16*time.Hour), madrid)
	if len(drop) != 1 || drop[0].ID != "manana" {
		t.Fatalf("se esperaba borrar solo la de la mañana, se borra %v", drop)
	}
}

func TestFailedCopiesDoNotTakeSlotsAndExpire(t *testing.T) {
	now := time.Date(2026, 12, 4, 12, 0, 0, 0, madrid)
	cs := []Copy{
		{ID: "mala-reciente", At: now.Add(-2 * time.Hour), Good: false},
		{ID: "buena", At: now.Add(-26 * time.Hour), Good: true},
		{ID: "mala-vieja", At: now.Add(-10 * 24 * time.Hour), Good: false},
	}
	drop := ids(Select(cs, Policy{1, 0, 0}, now, madrid))
	if drop["buena"] {
		t.Fatal("una copia mala no puede desplazar a la última buena")
	}
	if drop["mala-reciente"] {
		t.Fatal("una copia mala reciente se guarda para investigarla")
	}
	if !drop["mala-vieja"] {
		t.Fatal("una copia mala de hace más de una semana se borra")
	}
}

func TestNewestGoodCopySurvivesZeroPolicy(t *testing.T) {
	now := time.Date(2026, 12, 4, 12, 0, 0, 0, madrid)
	cs := []Copy{{ID: "unica", At: now.Add(-40 * 24 * time.Hour), Good: true}}
	if drop := Select(cs, Policy{}, now, madrid); len(drop) != 0 {
		t.Fatal("la última copia buena nunca se borra")
	}
}
