package commands

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"time"

	"github.com/spf13/cobra"

	"github.com/dp2005dario/GMS/cli/internal/api"
	"github.com/dp2005dario/GMS/cli/internal/upload"
)

var buildCmd = &cobra.Command{
	Use:   "build",
	Short: "Sube y consulta builds del juego de esta carpeta",
}

var (
	pushPlatform string
	pushVersion  string
	pushCommit   string
	pushBranch   string
)

var buildPushCmd = &cobra.Command{
	Use:     "push <archivo>",
	Short:   "Sube una build: calcula el hash, la registra, la sube y la verifica",
	Example: "  gms build push dist/juego.zip --platform steam --version 0.4.2",
	Args:    cobra.ExactArgs(1),
	RunE: func(cmd *cobra.Command, args []string) error {
		client, err := newClient()
		if err != nil {
			return err
		}
		proj, err := loadProject()
		if err != nil {
			return err
		}
		build, err := PushBuild(cmd.Context(), client, proj.StudioID, proj.GameID, args[0], PushOptions{
			Platform: pushPlatform,
			Version:  pushVersion,
			Commit:   firstNonEmpty(pushCommit, gitOutput("rev-parse", "HEAD")),
			Branch:   firstNonEmpty(pushBranch, gitOutput("rev-parse", "--abbrev-ref", "HEAD")),
			Log:      func(s string) { fmt.Println(s) },
		})
		if err != nil {
			return err
		}
		fmt.Printf("%s Build #%d de %s subida y verificada %s\n",
			lime("✓"), build.Number, proj.Game, muted("("+build.Platform+", "+upload.HumanBytes(build.SizeBytes)+")"))
		return nil
	},
}

// PushOptions configura una subida.
type PushOptions struct {
	Platform string
	Version  string
	Commit   string
	Branch   string
	Log      func(string)
}

// PushBuild ejecuta el flujo completo. Separado del comando para poder probarlo.
func PushBuild(ctx context.Context, client *api.Client, studioID, gameID, path string, opts PushOptions) (*api.Build, error) {
	log := opts.Log
	if log == nil {
		log = func(string) {}
	}
	if opts.Platform == "" {
		return nil, fmt.Errorf("indica la plataforma con --platform (steam, playstation, switch, web)")
	}
	log(muted("  Calculando SHA-256…"))
	size, hash, err := upload.HashFile(path)
	if err != nil {
		return nil, err
	}
	if size == 0 {
		return nil, fmt.Errorf("el archivo %s está vacío", path)
	}

	body := api.BuildCreate{Platform: opts.Platform, SizeBytes: size, SHA256: hash}
	if opts.Version != "" {
		body.Version = &opts.Version
	}
	if opts.Commit != "" {
		body.CommitSHA = &opts.Commit
	}
	if opts.Branch != "" && opts.Branch != "HEAD" {
		body.Branch = &opts.Branch
	}
	buildsPath := "/v1/studios/" + studioID + "/games/" + gameID + "/builds"
	var ticket api.UploadTicket
	if err := client.Do(ctx, "POST", buildsPath, body, &ticket); err != nil {
		return nil, err
	}
	log(fmt.Sprintf("%s Build #%d registrada %s", violet("◆"), ticket.Build.Number, muted(hash[:12]+"…")))

	start := time.Now()
	uploader := &http.Client{Timeout: 0} // sin límite: las builds pueden pesar GB
	err = upload.Put(ctx, uploader, ticket.UploadURL, path, func(sent, total int64) {
		pct := float64(sent) / float64(total) * 100
		speed := float64(sent) / time.Since(start).Seconds()
		fmt.Fprintf(os.Stderr, "\r  %s %5.1f%%  %s / %s  %s/s ",
			progressBar(pct), pct, upload.HumanBytes(sent), upload.HumanBytes(total), upload.HumanBytes(int64(speed)))
	})
	fmt.Fprintln(os.Stderr)
	if err != nil {
		return nil, err
	}

	var build api.Build
	if err := client.Do(ctx, "POST", buildsPath+"/"+ticket.Build.ID+"/complete", nil, &build); err != nil {
		return nil, err
	}
	return &build, nil
}

func progressBar(pct float64) string {
	const width = 24
	filled := int(pct / 100 * width)
	return cyan(strings.Repeat("█", filled)) + muted(strings.Repeat("░", width-filled))
}

var buildListCmd = &cobra.Command{
	Use:   "list",
	Short: "Lista las últimas builds del juego",
	RunE: func(cmd *cobra.Command, _ []string) error {
		client, err := newClient()
		if err != nil {
			return err
		}
		proj, err := loadProject()
		if err != nil {
			return err
		}
		var builds []api.Build
		path := "/v1/studios/" + proj.StudioID + "/games/" + proj.GameID + "/builds?limit=20"
		if err := client.Do(cmd.Context(), "GET", path, nil, &builds); err != nil {
			return err
		}
		if len(builds) == 0 {
			fmt.Println(muted("Todavía no hay builds. Sube la primera con «gms build push»."))
			return nil
		}
		rows := [][]string{{"#", "PLATAFORMA", "VERSIÓN", "ESTADO", "TAMAÑO", "COMMIT", "FECHA"}}
		for _, b := range builds {
			rows = append(rows, []string{fmt.Sprint(b.Number), b.Platform, deref(b.Version), statusLabel(b.Status),
				upload.HumanBytes(b.SizeBytes), short(deref(b.CommitSHA)), b.CreatedAt.Local().Format("02/01 15:04")})
		}
		printTable(rows, func(col int, cell string) string {
			if col == 3 {
				return statusColor(cell)
			}
			return cell
		})
		return nil
	},
}

func statusLabel(status string) string {
	switch status {
	case "uploaded":
		return "subida"
	case "failed":
		return "fallida"
	case "purged":
		// Liberada por una regla de conservación: el archivo ya no está
		return "liberada"
	default:
		return "pendiente"
	}
}

func statusColor(label string) string {
	switch strings.TrimSpace(label) {
	case "subida":
		return lime(label)
	case "fallida":
		return red(label)
	default:
		return muted(label)
	}
}

func deref(s *string) string {
	if s == nil {
		return "—"
	}
	return *s
}

func short(sha string) string {
	if len(sha) > 7 {
		return sha[:7]
	}
	return sha
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}

// gitOutput detecta commit y rama si la carpeta es un repositorio git.
func gitOutput(args ...string) string {
	out, err := exec.Command("git", args...).Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

func init() {
	buildPushCmd.Flags().StringVarP(&pushPlatform, "platform", "p", "", "plataforma: steam, playstation, switch, web")
	buildPushCmd.Flags().StringVarP(&pushVersion, "version", "v", "", "versión del juego, p. ej. 0.4.2")
	buildPushCmd.Flags().StringVar(&pushCommit, "commit", "", "commit (por defecto, el actual de git)")
	buildPushCmd.Flags().StringVar(&pushBranch, "branch", "", "rama (por defecto, la actual de git)")
	buildCmd.AddCommand(buildPushCmd, buildListCmd)
	rootCmd.AddCommand(buildCmd)
}
