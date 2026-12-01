package commands

import (
	"context"
	"fmt"
	"os/exec"
	"runtime"

	"github.com/spf13/cobra"

	"github.com/dp2005dario/GMS/cli/internal/api"
	"github.com/dp2005dario/GMS/cli/internal/auth"
)

var loginCmd = &cobra.Command{
	Use:   "login",
	Short: "Inicia sesión en GMS desde el navegador",
	RunE: func(cmd *cobra.Command, _ []string) error {
		ctx := cmd.Context()
		server := resolveServer()
		var config api.Config
		if err := api.New(server, nil).Do(ctx, "GET", "/v1/config", nil, &config); err != nil {
			return err
		}
		device, err := auth.StartDevice(ctx, config.OIDCIssuer, config.CLIClientID)
		if err != nil {
			return err
		}
		fmt.Println(violet("◆ ") + "Abre esta dirección y confirma el código " + lime(device.UserCode) + ":")
		fmt.Println("  " + cyan(device.VerificationURIComplete))
		openBrowser(device.VerificationURIComplete)
		fmt.Println(muted("  Esperando confirmación…"))

		creds, err := auth.WaitForApproval(ctx, server, config.OIDCIssuer, config.CLIClientID, device)
		if err != nil {
			return err
		}
		if err := auth.Save(creds); err != nil {
			return err
		}
		client := api.New(server, func(context.Context) (string, error) { return creds.AccessToken, nil })
		var me api.User
		if err := client.Do(ctx, "GET", "/v1/me", nil, &me); err != nil {
			return err
		}
		fmt.Printf("%s Sesión iniciada como %s en %s\n", lime("✓"), me.Email, server)
		return nil
	},
}

var logoutCmd = &cobra.Command{
	Use:   "logout",
	Short: "Cierra la sesión en este equipo",
	RunE: func(*cobra.Command, []string) error {
		if err := auth.Delete(); err != nil {
			return err
		}
		fmt.Println(lime("✓") + " Sesión cerrada")
		return nil
	},
}

var whoamiCmd = &cobra.Command{
	Use:   "whoami",
	Short: "Muestra con qué cuenta has iniciado sesión",
	RunE: func(cmd *cobra.Command, _ []string) error {
		client, err := newClient()
		if err != nil {
			return err
		}
		var me api.User
		if err := client.Do(cmd.Context(), "GET", "/v1/me", nil, &me); err != nil {
			return err
		}
		fmt.Printf("%s %s\n", me.DisplayName, muted("<"+me.Email+"> · "+client.Server))
		return nil
	},
}

func openBrowser(url string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	case "darwin":
		cmd = exec.Command("open", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	_ = cmd.Start() // si no se puede abrir, el usuario tiene la dirección en pantalla
}

func init() {
	rootCmd.AddCommand(loginCmd, logoutCmd, whoamiCmd)
}
