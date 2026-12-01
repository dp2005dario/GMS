package commands

import (
	"fmt"
	"os"
	"strings"

	"github.com/spf13/cobra"

	"github.com/dp2005dario/GMS/cli/internal/api"
	"github.com/dp2005dario/GMS/cli/internal/project"
)

var (
	initStudio    string
	initGame      string
	initCreate    string
	initEngine    string
	initPlatforms string
)

var initCmd = &cobra.Command{
	Use:   "init",
	Short: "Conecta esta carpeta con un juego de GMS (crea gms.yaml)",
	Example: "  gms init --game ecos-del-vacio\n" +
		"  gms init --create \"Ecos del Vacío\" --engine godot --platforms steam,web",
	RunE: func(cmd *cobra.Command, _ []string) error {
		ctx := cmd.Context()
		client, err := newClient()
		if err != nil {
			return err
		}
		studio, err := findStudio(ctx, client, initStudio)
		if err != nil {
			return err
		}
		gamesPath := "/v1/studios/" + studio.ID + "/games"

		var game api.Game
		switch {
		case initCreate != "":
			body := api.GameCreate{Name: initCreate, Platforms: splitList(initPlatforms)}
			if initEngine != "" {
				body.Engine = &initEngine
			}
			if len(body.Platforms) == 0 {
				return fmt.Errorf("indica al menos una plataforma con --platforms (steam, playstation, switch, web)")
			}
			if err := client.Do(ctx, "POST", gamesPath, body, &game); err != nil {
				return err
			}
			fmt.Printf("%s Juego creado: %s con entornos dev, qa y prod\n", lime("✓"), game.Name)
		case initGame != "":
			var games []api.Game
			if err := client.Do(ctx, "GET", gamesPath, nil, &games); err != nil {
				return err
			}
			found := false
			for _, g := range games {
				if g.ID == initGame || g.Slug == initGame {
					game, found = g, true
					break
				}
			}
			if !found {
				return fmt.Errorf("no encuentro el juego «%s» en %s: usa «gms games» para verlos", initGame, studio.Name)
			}
		default:
			return fmt.Errorf("indica un juego existente con --game o crea uno con --create \"Nombre\"")
		}

		wd, err := os.Getwd()
		if err != nil {
			return err
		}
		path, err := project.Write(wd, &project.Project{
			Server:   client.Server,
			StudioID: studio.ID,
			Studio:   studio.Slug,
			GameID:   game.ID,
			Game:     game.Slug,
		})
		if err != nil {
			return err
		}
		fmt.Printf("%s Carpeta conectada a %s / %s\n", lime("✓"), studio.Name, game.Name)
		fmt.Println(muted("  " + path))
		fmt.Println(muted("  Siguiente: gms build push <archivo> --platform " + firstOr(game.Platforms, "steam")))
		return nil
	},
}

func splitList(value string) []string {
	var out []string
	for _, part := range strings.Split(value, ",") {
		if part = strings.TrimSpace(strings.ToLower(part)); part != "" {
			out = append(out, part)
		}
	}
	return out
}

func firstOr(values []string, fallback string) string {
	if len(values) > 0 {
		return values[0]
	}
	return fallback
}

func init() {
	initCmd.Flags().StringVar(&initStudio, "studio", "", "estudio (identificador o id); opcional si solo tienes uno")
	initCmd.Flags().StringVar(&initGame, "game", "", "juego existente (identificador o id)")
	initCmd.Flags().StringVar(&initCreate, "create", "", "crea un juego nuevo con este nombre")
	initCmd.Flags().StringVar(&initEngine, "engine", "", "motor del juego nuevo: unity, unreal, godot, web, custom")
	initCmd.Flags().StringVar(&initPlatforms, "platforms", "", "plataformas del juego nuevo, separadas por comas")
	rootCmd.AddCommand(initCmd)
}
