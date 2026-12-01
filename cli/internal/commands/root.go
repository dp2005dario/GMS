// Package commands contiene los comandos de la CLI `gms`.
package commands

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"

	"github.com/spf13/cobra"

	"github.com/dp2005dario/GMS/cli/internal/api"
	"github.com/dp2005dario/GMS/cli/internal/auth"
	"github.com/dp2005dario/GMS/cli/internal/project"
)

// Version se rellena al compilar con -ldflags "-X .../cmd.Version=v0.1.0".
var Version = "dev"

const defaultServer = "http://localhost:8090"

var serverFlag string

var rootCmd = &cobra.Command{
	Use:   "gms",
	Short: "GMS · Game Management System desde la terminal",
	Long: "Conecta juegos, sube builds y consulta tu estudio en GMS.\n\n" +
		"Empieza con «gms login» y después «gms init» dentro de la carpeta de tu juego.",
	Version:       Version,
	SilenceUsage:  true,
	SilenceErrors: true,
}

// Execute ejecuta la CLI.
func Execute() {
	rootCmd.Version = Version
	hideFlagsInUseLine(rootCmd)
	if err := rootCmd.Execute(); err != nil {
		fmt.Fprintln(os.Stderr, red("✗ ")+err.Error())
		os.Exit(1)
	}
}

// hideFlagsInUseLine quita el «[flags]» en inglés de la línea de uso de cada comando.
func hideFlagsInUseLine(c *cobra.Command) {
	c.DisableFlagsInUseLine = true
	for _, child := range c.Commands() {
		hideFlagsInUseLine(child)
	}
}

func init() {
	rootCmd.PersistentFlags().StringVar(&serverFlag, "server", "", "dirección de GMS (por defecto, la de gms.yaml o "+defaultServer+")")
}

// resolveServer decide contra qué servidor trabajar: flag > GMS_SERVER > gms.yaml > sesión guardada > local.
func resolveServer() string {
	if serverFlag != "" {
		return strings.TrimRight(serverFlag, "/")
	}
	if env := os.Getenv("GMS_SERVER"); env != "" {
		return strings.TrimRight(env, "/")
	}
	if wd, err := os.Getwd(); err == nil {
		if p, _, err := project.Find(wd); err == nil && p.Server != "" {
			return p.Server
		}
	}
	if creds, err := auth.Load(); err == nil && creds.Server != "" {
		return creds.Server
	}
	return defaultServer
}

// newClient crea un cliente autenticado. En CI se puede usar la variable GMS_TOKEN.
func newClient() (*api.Client, error) {
	server := resolveServer()
	if token := os.Getenv("GMS_TOKEN"); token != "" {
		return api.New(server, func(context.Context) (string, error) { return token, nil }), nil
	}
	creds, err := auth.Load()
	if err != nil {
		return nil, err
	}
	if creds.Server != server {
		return nil, fmt.Errorf("tu sesión es de %s y estás usando %s: ejecuta «gms login --server %s»",
			creds.Server, server, server)
	}
	return api.New(server, func(ctx context.Context) (string, error) {
		return auth.AccessToken(ctx, creds)
	}), nil
}

// loadProject busca gms.yaml desde la carpeta actual hacia arriba.
func loadProject() (*project.Project, error) {
	wd, err := os.Getwd()
	if err != nil {
		return nil, err
	}
	p, _, err := project.Find(wd)
	if errors.Is(err, project.ErrNotFound) {
		return nil, err
	}
	return p, err
}

// --- Colores del sistema visual de GMS (24 bits, se ven en Windows Terminal) ---

func paint(hex, s string) string {
	if os.Getenv("NO_COLOR") != "" {
		return s
	}
	var r, g, b int
	fmt.Sscanf(hex, "%02x%02x%02x", &r, &g, &b)
	return fmt.Sprintf("\x1b[38;2;%d;%d;%dm%s\x1b[0m", r, g, b, s)
}

func violet(s string) string { return paint("8B7BFF", s) }
func cyan(s string) string   { return paint("5CC8FF", s) }
func lime(s string) string   { return paint("B7F36B", s) }
func red(s string) string    { return paint("FF7A59", s) }
func muted(s string) string  { return paint("A7AFBF", s) }
