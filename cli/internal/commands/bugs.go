package commands

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/spf13/cobra"

	"github.com/dp2005dario/GMS/cli/internal/api"
)

var (
	bugsAll       bool
	reproduceOut  string
	reproduceOpen bool
)

var bugsCmd = &cobra.Command{
	Use:   "bugs",
	Short: "Lista los bugs reportados desde el juego de esta carpeta",
	Example: `  gms bugs
  gms bugs --all`,
	Args: cobra.NoArgs,
	RunE: func(cmd *cobra.Command, args []string) error {
		client, err := newClient()
		if err != nil {
			return err
		}
		proj, err := loadProject()
		if err != nil {
			return err
		}
		path := fmt.Sprintf("/v1/studios/%s/games/%s/reports", proj.StudioID, proj.GameID)
		if !bugsAll {
			path += "?status=open"
		}
		var reports []api.BugReport
		if err := client.Do(cmd.Context(), http.MethodGet, path, nil, &reports); err != nil {
			return err
		}
		if len(reports) == 0 {
			fmt.Println(muted("No hay bugs abiertos en " + proj.Game + ". Los jugadores reportan con F8 dentro del juego."))
			return nil
		}
		rows := [][]string{{"#", "GRAVEDAD", "TÍTULO", "REPORTADO POR", "ENTORNO", "CUÁNDO", "ESTADO"}}
		for _, r := range reports {
			rows = append(rows, []string{
				strconv.Itoa(r.Number), severityLabel(r.Severity), truncate(r.Title, 48), orDefault(r.Reporter, "Jugador"),
				r.Environment, ago(r.CreatedAt), reportStatusLabel(r.Status),
			})
		}
		printTable(rows, func(col int, cell string) string {
			if col == 1 {
				return severityColor(cell)
			}
			return cell
		})
		fmt.Println(muted("\nPara revivir uno fotograma a fotograma: gms reproduce <número>"))
		return nil
	},
}

var reproduceCmd = &cobra.Command{
	Use:   "reproduce <número>",
	Short: "Revive un bug exactamente como lo vio el jugador (descarga la repetición y la abre)",
	Long: `Descarga la repetición exacta de un reporte (semilla, entrada del jugador en cada fotograma y la
configuración de LiveOps de cada momento) y la abre en el visor de GMS, donde se puede pausar, ir
fotograma a fotograma y comprobar con un hash que se llega al mismo estado que vio el jugador.`,
	Example: `  gms reproduce 12
  gms reproduce 12 --open=false --out bugs/`,
	Args: cobra.ExactArgs(1),
	RunE: func(cmd *cobra.Command, args []string) error {
		number, err := strconv.Atoi(strings.TrimPrefix(args[0], "#"))
		if err != nil || number < 1 {
			return fmt.Errorf("indica el número del reporte, por ejemplo: gms reproduce 12")
		}
		client, err := newClient()
		if err != nil {
			return err
		}
		proj, err := loadProject()
		if err != nil {
			return err
		}
		base := fmt.Sprintf("/v1/studios/%s/games/%s/reports/%d", proj.StudioID, proj.GameID, number)
		var report api.BugReport
		if err := client.Do(cmd.Context(), http.MethodGet, base, nil, &report); err != nil {
			return err
		}
		printReport(report)

		var replay json.RawMessage
		if err := client.Do(cmd.Context(), http.MethodGet, base+"/replay", nil, &replay); err != nil {
			return err
		}
		if err := os.MkdirAll(reproduceOut, 0o755); err != nil {
			return err
		}
		replayPath := filepath.Join(reproduceOut, fmt.Sprintf("bug-%d.replay.json", number))
		if err := os.WriteFile(replayPath, replay, 0o644); err != nil {
			return err
		}
		fmt.Printf("%s Repetición guardada en %s %s\n", lime("✓"), replayPath, muted("("+strconv.Itoa(len(replay)/1024)+" KB)"))
		if report.ScreenshotURL != nil {
			shotPath := filepath.Join(reproduceOut, fmt.Sprintf("bug-%d.jpg", number))
			if err := download(*report.ScreenshotURL, shotPath); err == nil {
				fmt.Printf("%s Captura guardada en %s\n", lime("✓"), shotPath)
			}
		}
		url := fmt.Sprintf("%s/%s/%s/qa?report=%d", client.Server, proj.Studio, proj.Game, number)
		if reproduceOpen {
			fmt.Println(muted("  Abriendo el visor: ") + cyan(url))
			openBrowser(url)
		} else {
			fmt.Println(muted("  Visor: ") + cyan(url))
		}
		fmt.Println(muted("  En el visor: espacio = pausa · ← → = fotograma a fotograma · al final se verifica el hash del estado"))
		return nil
	},
}

func printReport(r api.BugReport) {
	fmt.Printf("\n%s  %s\n", severityColor(severityLabel(r.Severity)), violet(fmt.Sprintf("#%d · %s", r.Number, r.Title)))
	if r.Description != nil && *r.Description != "" {
		fmt.Println("   " + strings.ReplaceAll(*r.Description, "\n", "\n   "))
	}
	config := "—"
	if r.ConfigVersion != nil {
		config = fmt.Sprintf("config v%d", *r.ConfigVersion)
	}
	fmt.Printf("   %s %s · %s · %s · %s\n", muted("Reportado por"), orDefault(r.Reporter, "Jugador"), ago(r.CreatedAt), r.Environment, config)
	fmt.Printf("   %s %.1f s (%d fotogramas) · huella %s\n\n", muted("Repetición"), float64(r.Frames)/60, r.Frames, r.ReplayHash)
}

func download(url, path string) error {
	resp, err := http.Get(url) //nolint:gosec // URL firmada que devuelve la propia API
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	defer f.Close()
	_, err = io.Copy(f, resp.Body)
	return err
}

func severityLabel(s string) string {
	return map[string]string{"low": "Baja", "medium": "Media", "high": "Alta", "critical": "Crítica"}[s]
}

func severityColor(label string) string {
	switch label {
	case "Crítica":
		return red(label)
	case "Alta":
		return violet(label)
	case "Media":
		return cyan(label)
	}
	return muted(label)
}

func reportStatusLabel(s string) string {
	return map[string]string{"open": "Abierto", "resolved": "Resuelto", "wont_fix": "No se arreglará"}[s]
}

func orDefault(s *string, fallback string) string {
	if s == nil || *s == "" {
		return fallback
	}
	return *s
}

func truncate(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n-1]) + "…"
}

func ago(t time.Time) string {
	d := time.Since(t)
	switch {
	case d < time.Minute:
		return "ahora mismo"
	case d < time.Hour:
		return fmt.Sprintf("hace %d min", int(d.Minutes()))
	case d < 48*time.Hour:
		return fmt.Sprintf("hace %d h", int(d.Hours()))
	}
	return fmt.Sprintf("hace %d días", int(d.Hours()/24))
}

func init() {
	bugsCmd.Flags().BoolVar(&bugsAll, "all", false, "incluye también los resueltos")
	reproduceCmd.Flags().StringVar(&reproduceOut, "out", ".", "carpeta donde guardar la repetición y la captura")
	reproduceCmd.Flags().BoolVar(&reproduceOpen, "open", true, "abre el visor en el navegador (--open=false para no abrirlo)")
	rootCmd.AddCommand(bugsCmd, reproduceCmd)
}
