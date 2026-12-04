// Package schedule calcula cuándo toca la próxima copia.
package schedule

import (
	"fmt"
	"time"
)

// Daily es una hora fija del día en una zona horaria (por ejemplo 03:30 en Europe/Madrid).
type Daily struct {
	Hour, Minute int
	Loc          *time.Location
}

// Parse lee «HH:MM».
func Parse(hhmm string, loc *time.Location) (Daily, error) {
	var h, m int
	if _, err := fmt.Sscanf(hhmm, "%d:%d", &h, &m); err != nil || h < 0 || h > 23 || m < 0 || m > 59 {
		return Daily{}, fmt.Errorf("hora no válida %q: usa el formato HH:MM", hhmm)
	}
	return Daily{Hour: h, Minute: m, Loc: loc}, nil
}

// Next devuelve la primera hora programada estrictamente posterior a now.
// En el cambio de hora, time.Date normaliza: si las 02:30 no existen, se usa la hora equivalente.
func (d Daily) Next(now time.Time) time.Time {
	local := now.In(d.Loc)
	at := time.Date(local.Year(), local.Month(), local.Day(), d.Hour, d.Minute, 0, 0, d.Loc)
	if !at.After(now) {
		at = time.Date(local.Year(), local.Month(), local.Day()+1, d.Hour, d.Minute, 0, 0, d.Loc)
	}
	return at
}

// Due dice si hay que hacer una copia ya: la última es más antigua que la hora programada más reciente.
// Así, si el PC estaba apagado a la hora de la copia, se hace al arrancar.
func (d Daily) Due(last, now time.Time) bool {
	prev := d.Next(now.AddDate(0, 0, -1))
	if prev.After(now) { // Next(ayer) puede caer hoy más tarde
		prev = prev.AddDate(0, 0, -1)
	}
	return last.Before(prev)
}
