package commands

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/spf13/cobra"
)

type deployBuild struct {
	Number int    `json:"number"`
	Label  string `json:"label"`
}

type versionHealth struct {
	Sessions  int      `json:"sessions"`
	ErrorRate *float64 `json:"error_rate"`
	FPS       *float64 `json:"fps"`
}

type rolloutCheck struct {
	At      time.Time     `json:"at"`
	Percent int           `json:"percent"`
	Canary  versionHealth `json:"canary"`
	Verdict string        `json:"verdict"`
	Action  string        `json:"action"`
}

type rollout struct {
	ID       string         `json:"id"`
	Platform string         `json:"platform"`
	Status   string         `json:"status"`
	Stages   []int          `json:"stages"`
	Stage    int            `json:"stage"`
	Percent  int            `json:"percent"`
	Reason   *string        `json:"reason"`
	Build    deployBuild    `json:"build"`
	Baseline *deployBuild   `json:"baseline"`
	Checks   []rolloutCheck `json:"checks"`
}

type deployOverview struct {
	Platforms []struct {
		Platform string       `json:"platform"`
		Stable   *deployBuild `json:"stable"`
		Rollout  *rollout     `json:"rollout"`
	} `json:"platforms"`
}

var (
	deployEnv    string
	deployStages string
	deployBake   time.Duration
	deployReason string
)

func deploysPath(env string) (string, error) {
	proj, err := loadProject()
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("/v1/studios/%s/games/%s/environments/%s/deploys", proj.StudioID, proj.GameID, env), nil
}

var deployCmd = &cobra.Command{
	Use:   "deploy <número de build>",
	Short: "Lanza una build de forma gradual (canary) con reversión automática",
	Long: `Lanza una build a un porcentaje creciente de jugadores. GMS compara en directo la versión nueva
con la estable (errores por jugador y FPS): si va peor la revierte sola; si va bien, avanza de etapa.
Si la plataforma aún no tiene versión en ese entorno, se publica directamente.`,
	Example: `  gms deploy 12
  gms deploy 12 --env prod --stages 5,25,50,100 --bake 10m --reason "arreglo del muro"`,
	Args: cobra.ExactArgs(1),
	RunE: func(cmd *cobra.Command, args []string) error {
		number, err := strconv.Atoi(strings.TrimPrefix(args[0], "#"))
		if err != nil {
			return fmt.Errorf("indica el número de la build, por ejemplo: gms deploy 12")
		}
		var stages []int
		for _, s := range strings.Split(deployStages, ",") {
			n, err := strconv.Atoi(strings.TrimSpace(strings.TrimSuffix(s, "%")))
			if err != nil {
				return fmt.Errorf("etapas no válidas: %q (ejemplo: 5,25,50,100)", deployStages)
			}
			stages = append(stages, n)
		}
		client, err := newClient()
		if err != nil {
			return err
		}
		path, err := deploysPath(deployEnv)
		if err != nil {
			return err
		}
		body := map[string]any{"build_number": number, "stages": stages, "bake_seconds": int(deployBake.Seconds())}
		if deployReason != "" {
			body["reason"] = deployReason
		}
		var r rollout
		if err := client.Do(cmd.Context(), http.MethodPost, path+"/rollouts", body, &r); err != nil {
			return err
		}
		if r.Status == "completed" {
			fmt.Printf("%s v%s publicada en %s para %s (primera versión de la plataforma)\n", lime("✓"), r.Build.Label, deployEnv, r.Platform)
			return nil
		}
		fmt.Printf("%s Lanzando v%s en %s · %s: %s al %d %% de los jugadores\n", lime("✓"), r.Build.Label, deployEnv, r.Platform, stagesBar(r), r.Percent)
		fmt.Println(muted("  GMS avanzará cada " + deployBake.String() + " si la versión sigue sana, o la revertirá sola si va peor."))
		fmt.Println(muted("  Sigue el progreso con: gms rollout --env " + deployEnv))
		return nil
	},
}

var rolloutCmd = &cobra.Command{
	Use:     "rollout",
	Short:   "Estado de los despliegues: versión estable y lanzamientos en curso",
	Example: "  gms rollout --env prod",
	Args:    cobra.NoArgs,
	RunE: func(cmd *cobra.Command, args []string) error {
		client, err := newClient()
		if err != nil {
			return err
		}
		path, err := deploysPath(deployEnv)
		if err != nil {
			return err
		}
		var o deployOverview
		if err := client.Do(cmd.Context(), http.MethodGet, path, nil, &o); err != nil {
			return err
		}
		for _, p := range o.Platforms {
			stable := muted("sin publicar")
			if p.Stable != nil {
				stable = "v" + p.Stable.Label
			}
			fmt.Printf("%s  estable: %s\n", violet(fmt.Sprintf("%-12s", p.Platform)), stable)
			if r := p.Rollout; r != nil {
				fmt.Printf("              lanzando v%s · %s · %s %d %%\n", r.Build.Label, rolloutStatusLabel(r.Status), stagesBar(*r), r.Percent)
				for i, c := range r.Checks {
					if i == 3 {
						break
					}
					rate := "—"
					if c.Canary.ErrorRate != nil {
						rate = fmt.Sprintf("%.3f", *c.Canary.ErrorRate)
					}
					fmt.Printf("              %s %s %3d %% · %d jugadores · %s errores/jugador%s\n",
						muted(c.At.Local().Format("15:04:05")), verdictMark(c.Verdict), c.Percent, c.Canary.Sessions, rate, actionLabel(c.Action))
				}
			}
		}
		return nil
	},
}

var rollbackCmd = &cobra.Command{
	Use:     "rollback <plataforma>",
	Short:   "Revierte ya el lanzamiento en curso de una plataforma",
	Example: "  gms rollback web --env prod",
	Args:    cobra.ExactArgs(1),
	RunE: func(cmd *cobra.Command, args []string) error {
		client, err := newClient()
		if err != nil {
			return err
		}
		path, err := deploysPath(deployEnv)
		if err != nil {
			return err
		}
		var o deployOverview
		if err := client.Do(cmd.Context(), http.MethodGet, path, nil, &o); err != nil {
			return err
		}
		for _, p := range o.Platforms {
			if p.Platform == args[0] && p.Rollout != nil {
				var r rollout
				if err := client.Do(cmd.Context(), http.MethodPost, path+"/rollouts/"+p.Rollout.ID+"/rollback", nil, &r); err != nil {
					return err
				}
				fmt.Printf("%s v%s revertida: todos los jugadores de %s vuelven a la versión estable\n", red("↩"), r.Build.Label, args[0])
				return nil
			}
		}
		return fmt.Errorf("no hay ningún lanzamiento en curso para %s en %s", args[0], deployEnv)
	},
}

func stagesBar(r rollout) string {
	parts := make([]string, len(r.Stages))
	for i, s := range r.Stages {
		label := strconv.Itoa(s) + "%"
		switch {
		case i < r.Stage:
			parts[i] = violet(label)
		case i == r.Stage:
			parts[i] = lime("[" + label + "]")
		default:
			parts[i] = muted(label)
		}
	}
	return strings.Join(parts, muted(" → "))
}

func rolloutStatusLabel(s string) string {
	return map[string]string{"running": "en curso", "paused": "en pausa", "completed": "completado", "rolled_back": "revertido"}[s]
}

func verdictMark(v string) string {
	switch v {
	case "healthy":
		return lime("✓")
	case "unhealthy":
		return red("✗")
	}
	return muted("…")
}

func actionLabel(a string) string {
	return map[string]string{"advance": lime(" → avanza"), "complete": lime(" → completado"), "rollback": red(" → revertido")}[a]
}

func init() {
	for _, c := range []*cobra.Command{deployCmd, rolloutCmd, rollbackCmd} {
		c.Flags().StringVar(&deployEnv, "env", "prod", "entorno: dev, qa o prod")
	}
	deployCmd.Flags().StringVar(&deployStages, "stages", "5,25,50,100", "porcentajes de cada etapa")
	deployCmd.Flags().DurationVar(&deployBake, "bake", 5*time.Minute, "espera mínima en cada etapa")
	deployCmd.Flags().StringVar(&deployReason, "reason", "", "motivo del lanzamiento")
	rootCmd.AddCommand(deployCmd, rolloutCmd, rollbackCmd)
}
