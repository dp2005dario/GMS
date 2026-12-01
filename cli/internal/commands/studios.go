package commands

import (
	"context"
	"fmt"
	"os"
	"strings"
	"text/tabwriter"

	"github.com/spf13/cobra"

	"github.com/dp2005dario/GMS/cli/internal/api"
)

var studiosCmd = &cobra.Command{
	Use:   "studios",
	Short: "Lista tus estudios",
	RunE: func(cmd *cobra.Command, _ []string) error {
		client, err := newClient()
		if err != nil {
			return err
		}
		var studios []api.Studio
		if err := client.Do(cmd.Context(), "GET", "/v1/studios", nil, &studios); err != nil {
			return err
		}
		if len(studios) == 0 {
			fmt.Println(muted("Aún no perteneces a ningún estudio."))
			return nil
		}
		w := tabwriter.NewWriter(os.Stdout, 0, 0, 3, ' ', 0)
		fmt.Fprintln(w, muted("ESTUDIO\tIDENTIFICADOR\tROL"))
		for _, s := range studios {
			fmt.Fprintf(w, "%s\t%s\t%s\n", s.Name, s.Slug, s.Role)
		}
		return w.Flush()
	},
}

var gamesStudio string

var gamesCmd = &cobra.Command{
	Use:   "games",
	Short: "Lista los juegos de un estudio",
	RunE: func(cmd *cobra.Command, _ []string) error {
		client, err := newClient()
		if err != nil {
			return err
		}
		ref := gamesStudio
		if ref == "" {
			if p, err := loadProject(); err == nil {
				ref = p.StudioID
			}
		}
		studio, err := findStudio(cmd.Context(), client, ref)
		if err != nil {
			return err
		}
		var games []api.Game
		if err := client.Do(cmd.Context(), "GET", "/v1/studios/"+studio.ID+"/games", nil, &games); err != nil {
			return err
		}
		w := tabwriter.NewWriter(os.Stdout, 0, 0, 3, ' ', 0)
		fmt.Fprintln(w, muted("JUEGO\tIDENTIFICADOR\tPLATAFORMAS"))
		for _, g := range games {
			fmt.Fprintf(w, "%s\t%s\t%s\n", g.Name, g.Slug, strings.Join(g.Platforms, ", "))
		}
		return w.Flush()
	},
}

// findStudio localiza un estudio por id o identificador. Si ref está vacío y solo hay uno, lo elige.
func findStudio(ctx context.Context, client *api.Client, ref string) (*api.Studio, error) {
	var studios []api.Studio
	if err := client.Do(ctx, "GET", "/v1/studios", nil, &studios); err != nil {
		return nil, err
	}
	if ref == "" {
		switch len(studios) {
		case 0:
			return nil, fmt.Errorf("no perteneces a ningún estudio todavía: créalo en la web o en /api/docs")
		case 1:
			return &studios[0], nil
		default:
			return nil, fmt.Errorf("tienes varios estudios: indica cuál con --studio (%s)", studioSlugs(studios))
		}
	}
	for i, s := range studios {
		if s.ID == ref || s.Slug == ref {
			return &studios[i], nil
		}
	}
	return nil, fmt.Errorf("no encuentro el estudio «%s» (tienes: %s)", ref, studioSlugs(studios))
}

func studioSlugs(studios []api.Studio) string {
	slugs := make([]string, len(studios))
	for i, s := range studios {
		slugs[i] = s.Slug
	}
	return strings.Join(slugs, ", ")
}

func init() {
	gamesCmd.Flags().StringVar(&gamesStudio, "studio", "", "estudio (identificador o id)")
	rootCmd.AddCommand(studiosCmd, gamesCmd)
}
