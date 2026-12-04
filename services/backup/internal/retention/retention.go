// Package retention decide qué copias se guardan: esquema abuelo-padre-hijo.
//
// Se conserva la copia más reciente de cada uno de los últimos N días, N semanas (ISO) y N meses.
// Solo cuentan las copias buenas (comprobadas o sin comprobar); las que fallaron la comprobación no
// ocupan hueco y se borran pasada una semana, después de dar tiempo a investigarlas.
package retention

import (
	"fmt"
	"sort"
	"time"
)

type Policy struct {
	Daily, Weekly, Monthly int
}

// Copy es lo mínimo que la retención necesita saber de una copia.
type Copy struct {
	ID   string
	At   time.Time
	Good bool
}

// KeepFailedFor es cuánto se guarda una copia que no pasó la comprobación.
const KeepFailedFor = 7 * 24 * time.Hour

// Select devuelve qué copias borrar. La más reciente buena nunca se borra.
func Select(copies []Copy, p Policy, now time.Time, loc *time.Location) (drop []Copy) {
	sorted := append([]Copy(nil), copies...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i].At.After(sorted[j].At) })

	keep := map[string]bool{}
	periods := []struct {
		limit int
		key   func(time.Time) string
	}{
		{p.Daily, func(t time.Time) string { return t.Format("2006-01-02") }},
		{p.Weekly, func(t time.Time) string { y, w := t.ISOWeek(); return fmt.Sprintf("%d-W%02d", y, w) }},
		{p.Monthly, func(t time.Time) string { return t.Format("2006-01") }},
	}
	for _, period := range periods {
		seen := map[string]bool{}
		for _, c := range sorted {
			if !c.Good || len(seen) >= period.limit {
				continue
			}
			k := period.key(c.At.In(loc))
			if !seen[k] {
				seen[k] = true
				keep[c.ID] = true // la primera de cada periodo es la más reciente
			}
		}
	}
	for _, c := range sorted {
		if c.Good {
			keep[c.ID] = true
			break
		}
	}

	for _, c := range sorted {
		if keep[c.ID] {
			continue
		}
		if !c.Good && now.Sub(c.At) < KeepFailedFor {
			continue
		}
		drop = append(drop, c)
	}
	return drop
}
