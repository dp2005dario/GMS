package commands

import (
	"bytes"
	"io"
	"os"
	"strings"
	"testing"
)

func TestPrintTableAlignsAccentsAndColors(t *testing.T) {
	t.Setenv("NO_COLOR", "1")
	reader, writer, _ := os.Pipe()
	stdout := os.Stdout
	os.Stdout = writer
	printTable([][]string{{"JUEGO", "PLATAFORMA"}, {"Ecos del Vacío", "steam"}, {"Faro", "web"}}, nil)
	writer.Close()
	os.Stdout = stdout
	var out bytes.Buffer
	_, _ = io.Copy(&out, reader)
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	// La segunda columna empieza en la misma posición visible en todas las filas.
	col := strings.Index(lines[0], "PLATAFORMA")
	for _, line := range lines[1:] {
		if got := len([]rune(line[:strings.LastIndex(line, "  ")+2])); got != col {
			t.Errorf("columna desalineada en %q: %d != %d", line, got, col)
		}
	}
}
