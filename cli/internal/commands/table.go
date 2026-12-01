package commands

import (
	"fmt"
	"strings"
	"unicode/utf8"
)

// printTable alinea columnas midiendo el texto visible y colorea después de rellenar,
// así los códigos de color no descuadran la tabla (lo que le pasaba a tabwriter).
func printTable(rows [][]string, colorize func(col int, cell string) string) {
	if len(rows) == 0 {
		return
	}
	widths := make([]int, len(rows[0]))
	for _, row := range rows {
		for i, cell := range row {
			widths[i] = max(widths[i], utf8.RuneCountInString(cell))
		}
	}
	for r, row := range rows {
		var line strings.Builder
		for i, cell := range row {
			padded := cell
			if i < len(row)-1 {
				padded += strings.Repeat(" ", widths[i]-utf8.RuneCountInString(cell)+3)
			}
			switch {
			case r == 0:
				padded = muted(padded)
			case colorize != nil:
				padded = colorize(i, padded)
			}
			line.WriteString(padded)
		}
		fmt.Println(line.String())
	}
}
