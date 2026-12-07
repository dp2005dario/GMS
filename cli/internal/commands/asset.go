package commands

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/spf13/cobra"

	"github.com/dp2005dario/GMS/cli/internal/api"
	"github.com/dp2005dario/GMS/cli/internal/upload"
)

// Museo de assets: subir modelos, ver sus semáforos por plataforma, buscarlos y bajar la variante de cada una.

var platformOrder = []string{"steam", "playstation", "switch", "web"}

var platformNames = map[string]string{"steam": "Steam", "playstation": "PlayStation", "switch": "Switch", "web": "Web"}

var kindNames = map[string]string{
	"character": "personaje", "prop": "objeto", "environment": "escenario", "vehicle": "vehículo", "weapon": "arma",
	"animation": "animación", "texture": "textura", "ui": "interfaz", "audio": "sonido",
}

var reviewNames = map[string]string{
	"wip": "en curso", "review": "en revisión", "approved": "aprobado", "changes_requested": "cambios pedidos",
	"in_game": "en el juego",
}

// Formatos de cada tipo (los mismos que admite la API).
var (
	modelFormats  = []string{"glb", "gltf", "fbx"}
	formatsByKind = map[string][]string{
		"character": modelFormats, "prop": modelFormats, "environment": modelFormats, "vehicle": modelFormats,
		"weapon": modelFormats, "animation": modelFormats,
		"texture": {"png", "jpg", "jpeg", "webp", "ktx2"},
		"ui":      {"png", "jpg", "jpeg", "webp", "svg"},
		"audio":   {"wav", "ogg", "mp3"},
	}
	audioFormats = formatsByKind["audio"]
	originRe     = regexp.MustCompile(`^[a-z0-9-]{2,20}$`)
)

func amber(s string) string { return paint("FFC857", s) }

// light pinta un semáforo: ● verde, ámbar o rojo (y «…» mientras se procesa).
func light(status string) string {
	if os.Getenv("NO_COLOR") != "" {
		// Sin color un punto no dice nada: símbolos que se distinguen
		return map[string]string{"green": "✓", "amber": "!", "red": "✗"}[status] + map[bool]string{true: "…"}[status == ""]
	}
	switch status {
	case "green":
		return lime("●")
	case "amber":
		return amber("●")
	case "red":
		return red("●")
	default:
		return muted("…")
	}
}

var statusWords = map[string]string{"green": "verde", "amber": "ámbar", "red": "rojo"}

func statusPaint(status, s string) string {
	switch status {
	case "green":
		return lime(s)
	case "amber":
		return amber(s)
	case "red":
		return red(s)
	default:
		return muted(s)
	}
}

var assetCmd = &cobra.Command{
	Use:   "asset",
	Short: "Museo de assets: sube modelos, texturas, animaciones, sonidos e iconos, mira sus semáforos y baja la versión optimizada",
	Example: `  gms asset push modelos/caballero.glb --kind character --tags héroe,armadura
  gms asset push texturas/runas.png --kind texture
  gms asset push sonidos/golpe.wav
  gms asset push espada.glb --kind weapon --origin blender
  gms asset push modelos/caballero-v2.glb --to caballero --note "Con animaciones"
  gms asset list --red switch
  gms asset search "cofre del tesoro dorado"
  gms asset pull caballero --platform switch`,
}

// ---------- push ----------

var (
	assetName       string
	assetKind       string
	assetTags       string
	assetTo         string
	assetNote       string
	assetLicense    string
	assetAuthor     string
	assetStudioWide bool
	assetNoWait     bool
	assetOrigin     string
)

// AssetPushOptions configura una subida al museo.
type AssetPushOptions struct {
	Name    string
	Kind    string
	Tags    []string
	GameID  string // vacío: de todo el estudio
	To      string // slug de un asset existente: sube una versión nueva
	Note    string
	License string
	Author  string
	// Desde dónde se sube («cli» por defecto; el complemento de Blender manda «blender»)
	Origin string
	Log    func(string)
}

var validKinds = []string{"character", "prop", "environment", "vehicle", "weapon", "animation", "texture", "ui", "audio"}

// PushAsset registra el asset (o la versión nueva), sube el archivo y avisa a GMS para que lo procese.
func PushAsset(ctx context.Context, client *api.Client, studioID, path string, opts AssetPushOptions) (*api.AssetTicket, error) {
	log := opts.Log
	if log == nil {
		log = func(string) {}
	}
	ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(path), "."))
	known := false
	for _, formats := range formatsByKind {
		known = known || contains(formats, ext)
	}
	if !known {
		return nil, fmt.Errorf("formato no admitido: modelos .glb, .gltf o .fbx; imágenes .png, .jpg, .webp, .ktx2 o .svg; sonidos .wav, .ogg o .mp3")
	}
	if opts.Origin == "" {
		opts.Origin = "cli"
	}
	if !originRe.MatchString(opts.Origin) {
		return nil, fmt.Errorf("origen «%s» no válido: minúsculas, números y guiones (blender, maya, cli…)", opts.Origin)
	}
	if opts.To == "" {
		if opts.Kind == "" && contains(audioFormats, ext) {
			opts.Kind = "audio" // un sonido solo puede ser un sonido
		}
		if opts.Kind == "" {
			return nil, fmt.Errorf("indica el tipo con --kind (%s)", strings.Join(validKinds, ", "))
		}
		if !contains(validKinds, opts.Kind) {
			return nil, fmt.Errorf("tipo «%s» no válido: usa %s", opts.Kind, strings.Join(validKinds, ", "))
		}
		if !contains(formatsByKind[opts.Kind], ext) {
			return nil, fmt.Errorf("un .%s no puede ser %s: usa .%s", ext, kindNames[opts.Kind], strings.Join(formatsByKind[opts.Kind], ", ."))
		}
	}
	log(muted("  Calculando SHA-256…"))
	size, hash, err := upload.HashFile(path)
	if err != nil {
		return nil, err
	}
	if size == 0 {
		return nil, fmt.Errorf("el archivo %s está vacío", path)
	}
	filename := filepath.Base(path)
	base := "/v1/studios/" + studioID + "/assets"
	var ticket api.AssetTicket
	if opts.To != "" {
		body := api.AssetFile{Filename: filename, SizeBytes: size, SHA256: hash, Note: optional(opts.Note), Origin: optional(opts.Origin)}
		if err := client.Do(ctx, http.MethodPost, base+"/"+url.PathEscape(opts.To)+"/versions", body, &ticket); err != nil {
			return nil, err
		}
	} else {
		name := opts.Name
		if name == "" {
			name = nameFromFile(filename)
		}
		body := api.AssetCreate{
			Name: name, Kind: opts.Kind, Filename: filename, SizeBytes: size, SHA256: hash,
			Note: optional(opts.Note), GameID: optional(opts.GameID), Tags: opts.Tags,
			License: optional(opts.License), Author: optional(opts.Author), Origin: optional(opts.Origin),
		}
		if err := client.Do(ctx, http.MethodPost, base, body, &ticket); err != nil {
			return nil, err
		}
	}
	log(fmt.Sprintf("%s %s v%d registrado %s", violet("◆"), ticket.Asset.Name, ticket.Version.Number, muted(hash[:12]+"…")))

	start := time.Now()
	err = upload.Put(ctx, &http.Client{Timeout: 0}, ticket.UploadURL, path, func(sent, total int64) {
		pct := float64(sent) / float64(total) * 100
		speed := float64(sent) / max(time.Since(start).Seconds(), 0.001)
		fmt.Fprintf(os.Stderr, "\r  %s %5.1f%%  %s / %s  %s/s ",
			progressBar(pct), pct, upload.HumanBytes(sent), upload.HumanBytes(total), upload.HumanBytes(int64(speed)))
	})
	fmt.Fprintln(os.Stderr)
	if err != nil {
		return nil, err
	}
	path = fmt.Sprintf("%s/%s/versions/%d/complete", base, ticket.Asset.ID, ticket.Version.Number)
	if err := client.Do(ctx, http.MethodPost, path, nil, nil); err != nil {
		return nil, err
	}
	return &ticket, nil
}

// WaitProcessed espera a que GMS termine de procesar la versión (ficha, miniatura, optimización, CLIP).
func WaitProcessed(ctx context.Context, client *api.Client, studioID, assetID string, number int, every, timeout time.Duration) (*api.Asset, error) {
	deadline := time.Now().Add(timeout)
	for {
		var asset api.Asset
		if err := client.Do(ctx, http.MethodGet, "/v1/studios/"+studioID+"/assets/"+assetID, nil, &asset); err != nil {
			return nil, err
		}
		for _, v := range asset.Versions {
			if v.Number != number {
				continue
			}
			switch v.Status {
			case "ready":
				return &asset, nil
			case "failed":
				return &asset, fmt.Errorf("GMS no pudo procesar el modelo: %s", orDefault(v.Error, "error desconocido"))
			}
		}
		if time.Now().After(deadline) {
			return &asset, fmt.Errorf("sigue procesándose; míralo luego con «gms asset list» o en la web")
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(every):
		}
	}
}

var assetPushCmd = &cobra.Command{
	Use:   "push <archivo>",
	Short: "Sube un modelo, una textura, una animación, un sonido o un icono y espera a ver sus semáforos",
	Args:  cobra.ExactArgs(1),
	RunE: func(cmd *cobra.Command, args []string) error {
		client, err := newClient()
		if err != nil {
			return err
		}
		proj, err := loadProject()
		if err != nil {
			return err
		}
		gameID := proj.GameID
		if assetStudioWide {
			gameID = ""
		}
		ticket, err := PushAsset(cmd.Context(), client, proj.StudioID, args[0], AssetPushOptions{
			Name: assetName, Kind: assetKind, Tags: splitTags(assetTags), GameID: gameID, To: assetTo,
			Note: assetNote, License: assetLicense, Author: assetAuthor, Origin: assetOrigin,
			Log: func(s string) { fmt.Println(s) },
		})
		if err != nil {
			return err
		}
		fmt.Printf("%s Subido. GMS lo está procesando: ficha técnica, miniatura y versiones optimizadas…\n", lime("✓"))
		if assetNoWait {
			return nil
		}
		asset, err := WaitProcessed(cmd.Context(), client, proj.StudioID, ticket.Asset.ID, ticket.Version.Number, 2*time.Second, 15*time.Minute)
		if err != nil {
			return err
		}
		printProcessed(asset, ticket.Version.Number)
		return nil
	},
}

// printProcessed enseña el resultado: ficha, semáforo por plataforma con el motivo y lo que hizo la optimización.
func printProcessed(asset *api.Asset, number int) {
	var version *api.AssetVersion
	for i := range asset.Versions {
		if asset.Versions[i].Number == number {
			version = &asset.Versions[i]
		}
	}
	if version == nil {
		return
	}
	fmt.Printf("\n%s %s v%d %s\n", violet("◆"), asset.Name, number, muted("("+asset.Slug+")"))
	if version.Stats != nil {
		fmt.Printf("  %s triángulos · %s materiales · %s huesos · %s animaciones\n",
			number3(version.Stats["triangles"]), number3(version.Stats["materials"]), number3(version.Stats["bones"]),
			strconv.Itoa(listLen(version.Stats["animations"])))
	}
	rows := [][]string{{"PLATAFORMA", "ORIGINAL", "FINAL", "MOTIVO"}}
	for _, p := range platformOrder {
		s, ok := asset.PlatformStatus[p]
		if !ok {
			continue
		}
		reason := "dentro del presupuesto"
		if len(s.Reasons) > 0 {
			reason = s.Reasons[0].Message
		} else if s.Optimized != nil {
			reason = "optimizado: " + firstReason(s.OriginalReasons)
		}
		rows = append(rows, []string{platformNames[p], "● " + statusWords[s.Original], "● " + statusWords[s.Status], reason})
	}
	// Los anchos se miden con el texto final («● rojo») y luego solo se colorea
	printTable(rows, func(col int, cell string) string {
		if col == 1 || col == 2 {
			for status, word := range statusWords {
				if strings.Contains(cell, word) {
					return statusPaint(status, cell)
				}
			}
		}
		return cell
	})
	for _, v := range version.Variants {
		for _, w := range v.Warnings {
			fmt.Printf("  %s %s: %s\n", amber("!"), platformNames[v.Platform], w)
		}
	}
	for _, change := range version.Diff {
		fmt.Printf("  %s %v\n", cyan("Δ"), change["text"])
	}
	for _, s := range version.Similar {
		fmt.Printf("  %s Se parece mucho a «%v» (%v): ¿es un duplicado?\n", amber("!"), s["name"], s["slug"])
	}
	for _, c := range version.Checks {
		if ok, _ := c["ok"].(bool); !ok {
			fmt.Printf("  %s %v\n", amber("!"), c["message"])
		}
	}
}

func firstReason(reasons []api.StatusReason) string {
	if len(reasons) == 0 {
		return "se pasaba"
	}
	runes := []rune(reasons[0].Message)
	return "antes " + strings.ToLower(string(runes[:1])) + string(runes[1:])
}

// ---------- list ----------

var (
	listRed    string
	listKind   string
	listStatus string
	listGame   bool
	listQuery  string
	listLimit  int
)

var assetListCmd = &cobra.Command{
	Use:   "list",
	Short: "Lista los assets del estudio con su semáforo en cada plataforma",
	Example: `  gms asset list
  gms asset list --red switch          # los que siguen en rojo en Switch
  gms asset list --kind character --status review`,
	Args: cobra.NoArgs,
	RunE: func(cmd *cobra.Command, _ []string) error {
		client, err := newClient()
		if err != nil {
			return err
		}
		proj, err := loadProject()
		if err != nil {
			return err
		}
		if listRed != "" && !contains(platformOrder, listRed) {
			return fmt.Errorf("plataforma «%s» no válida: usa %s", listRed, strings.Join(platformOrder, ", "))
		}
		params := url.Values{"limit": {strconv.Itoa(listLimit)}}
		setIf(params, "red", listRed)
		setIf(params, "kind", listKind)
		setIf(params, "status", listStatus)
		setIf(params, "q", listQuery)
		if listGame {
			params.Set("game_id", proj.GameID)
		}
		var page api.AssetPage
		if err := client.Do(cmd.Context(), http.MethodGet, "/v1/studios/"+proj.StudioID+"/assets?"+params.Encode(), nil, &page); err != nil {
			return err
		}
		if len(page.Items) == 0 {
			fmt.Println(muted("No hay assets con esos filtros. Sube uno con «gms asset push modelo.glb --kind prop»."))
			return nil
		}
		printAssets(page.Items, false)
		fmt.Println(muted(fmt.Sprintf("\n%d de %d", len(page.Items), page.Total)))
		return nil
	},
}

func printAssets(items []api.Asset, withScore bool) {
	header := []string{"SLUG", "NOMBRE", "TIPO", "V", "REVISIÓN", "STEAM", "PS", "SWITCH", "WEB"}
	if withScore {
		header = append([]string{"PARECIDO"}, header...)
	}
	rows := [][]string{header}
	for _, a := range items {
		row := []string{a.Slug, truncate(a.Name, 32), kindNames[a.Kind], "v" + strconv.Itoa(a.CurrentVersion), reviewNames[a.ReviewStatus]}
		for _, p := range platformOrder {
			status := a.PlatformStatus[p].Status
			if a.Processing && a.CurrentVersion == 0 {
				status = ""
			}
			row = append(row, status)
		}
		if withScore {
			score := "—"
			if a.Score != nil {
				score = fmt.Sprintf("%.2f", *a.Score)
			}
			row = append([]string{score}, row...)
		}
		rows = append(rows, row)
	}
	first := 5
	if withScore {
		first = 6
	}
	printTable(rows, func(col int, cell string) string {
		if col >= first {
			word := strings.TrimSpace(cell)
			return light(word) + strings.Repeat(" ", max(0, len([]rune(cell))-1))
		}
		return cell
	})
}

// ---------- search ----------

var assetSearchCmd = &cobra.Command{
	Use:   "search <frase>",
	Short: "Busca en lenguaje natural: compara la frase con el aspecto de cada modelo (CLIP) y con su nombre",
	Example: `  gms asset search "cofre del tesoro dorado"
  gms asset search "soldado con casco y espada"`,
	Args: cobra.MinimumNArgs(1),
	RunE: func(cmd *cobra.Command, args []string) error {
		client, err := newClient()
		if err != nil {
			return err
		}
		proj, err := loadProject()
		if err != nil {
			return err
		}
		params := url.Values{"q": {strings.Join(args, " ")}, "limit": {"10"}}
		setIf(params, "kind", listKind)
		var page api.AssetPage
		if err := client.Do(cmd.Context(), http.MethodGet, "/v1/studios/"+proj.StudioID+"/assets/search?"+params.Encode(), nil, &page); err != nil {
			return err
		}
		if len(page.Items) == 0 {
			fmt.Println(muted("Nada parecido en el museo."))
			return nil
		}
		printAssets(page.Items, true)
		return nil
	},
}

// ---------- pull ----------

var (
	pullPlatform string
	pullVersion  int
	pullOriginal bool
	pullOut      string
)

// PullAsset descarga la versión optimizada para una plataforma (o el modelo procesado, o el original).
func PullAsset(ctx context.Context, client *api.Client, studioID, ref, platform string, version int, original bool, out string) (*api.AssetDownload, string, error) {
	params := url.Values{}
	setIf(params, "platform", platform)
	if version > 0 {
		params.Set("version", strconv.Itoa(version))
	}
	if original {
		params.Set("original", "true")
	}
	var link api.AssetDownload
	path := "/v1/studios/" + studioID + "/assets/" + url.PathEscape(ref) + "/download?" + params.Encode()
	if err := client.Do(ctx, http.MethodGet, path, nil, &link); err != nil {
		return nil, "", err
	}
	if out == "" {
		out = link.Filename
	} else if info, err := os.Stat(out); err == nil && info.IsDir() {
		out = filepath.Join(out, link.Filename)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, link.URL, nil)
	if err != nil {
		return nil, "", err
	}
	resp, err := (&http.Client{Timeout: 0}).Do(req)
	if err != nil {
		return nil, "", fmt.Errorf("no se pudo descargar: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		return nil, "", fmt.Errorf("el almacenamiento respondió HTTP %d", resp.StatusCode)
	}
	tmp := out + ".descargando"
	file, err := os.Create(tmp)
	if err != nil {
		return nil, "", err
	}
	written, err := io.Copy(file, resp.Body)
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err == nil && link.Bytes > 0 && written != link.Bytes {
		err = fmt.Errorf("descarga incompleta: %d de %d bytes", written, link.Bytes)
	}
	if err != nil {
		_ = os.Remove(tmp)
		return nil, "", err
	}
	if err := os.Rename(tmp, out); err != nil {
		return nil, "", err
	}
	return &link, out, nil
}

var assetPullCmd = &cobra.Command{
	Use:   "pull <slug>",
	Short: "Descarga un asset: con --platform, la versión optimizada para esa plataforma",
	Example: `  gms asset pull caballero --platform switch
  gms asset pull thornwarden --platform web -o modelos/
  gms asset pull capitan-de-los-tercios --version 1 --original`,
	Args: cobra.ExactArgs(1),
	RunE: func(cmd *cobra.Command, args []string) error {
		if pullPlatform != "" && !contains(platformOrder, pullPlatform) {
			return fmt.Errorf("plataforma «%s» no válida: usa %s", pullPlatform, strings.Join(platformOrder, ", "))
		}
		client, err := newClient()
		if err != nil {
			return err
		}
		proj, err := loadProject()
		if err != nil {
			return err
		}
		link, out, err := PullAsset(cmd.Context(), client, proj.StudioID, args[0], pullPlatform, pullVersion, pullOriginal, pullOut)
		if err != nil {
			return err
		}
		what := map[string]string{
			"variant":  "versión optimizada para " + platformNames[pullPlatform],
			"original": "archivo original",
			"glb":      "modelo",
		}[link.Kind]
		if link.Kind == "glb" && pullPlatform != "" {
			what = "modelo (ya cabía en " + platformNames[pullPlatform] + ": no necesita variante)"
		}
		fmt.Printf("%s %s v%d → %s %s\n", lime("✓"), what, link.Version, out, muted("("+upload.HumanBytes(link.Bytes)+")"))
		return nil
	},
}

// ---------- utilidades ----------

func optional(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func contains(list []string, value string) bool {
	for _, v := range list {
		if v == value {
			return true
		}
	}
	return false
}

func setIf(params url.Values, key, value string) {
	if value != "" {
		params.Set(key, value)
	}
}

func splitTags(s string) []string {
	var tags []string
	for _, t := range strings.Split(s, ",") {
		if t = strings.TrimSpace(t); t != "" {
			tags = append(tags, t)
		}
	}
	return tags
}

// nameFromFile: «capitan_tercios-v2.glb» → «Capitan tercios v2».
func nameFromFile(filename string) string {
	name := strings.TrimSuffix(filename, filepath.Ext(filename))
	name = strings.NewReplacer("_", " ", "-", " ").Replace(name)
	name = strings.Join(strings.Fields(name), " ")
	if name == "" {
		return "Asset"
	}
	runes := []rune(name)
	return strings.ToUpper(string(runes[0])) + string(runes[1:])
}

// number3 formatea números de la ficha con separador de miles español: 89066 → «89.066».
func number3(v any) string {
	f, ok := v.(float64)
	if !ok {
		return "0"
	}
	s := strconv.FormatInt(int64(f), 10)
	for i := len(s) - 3; i > 0; i -= 3 {
		s = s[:i] + "." + s[i:]
	}
	return s
}

func listLen(v any) int {
	list, _ := v.([]any)
	return len(list)
}

func init() {
	assetPushCmd.Flags().StringVarP(&assetKind, "kind", "k", "", "tipo: "+strings.Join(validKinds, ", "))
	assetPushCmd.Flags().StringVar(&assetOrigin, "origin", "cli", "desde dónde se sube (blender, maya, cli…): sale como «Subido desde» en la web")
	assetPushCmd.Flags().StringVarP(&assetName, "name", "n", "", "nombre (por defecto, el del archivo)")
	assetPushCmd.Flags().StringVarP(&assetTags, "tags", "t", "", "etiquetas separadas por comas")
	assetPushCmd.Flags().StringVar(&assetTo, "to", "", "slug de un asset que ya existe: sube una versión nueva")
	assetPushCmd.Flags().StringVar(&assetNote, "note", "", "nota de la versión («Con animaciones»)")
	assetPushCmd.Flags().StringVar(&assetLicense, "license", "", "licencia (CC0, CC BY 4.0…)")
	assetPushCmd.Flags().StringVar(&assetAuthor, "author", "", "autor o fuente")
	assetPushCmd.Flags().BoolVar(&assetStudioWide, "studio", false, "de todo el estudio, no solo del juego de esta carpeta")
	assetPushCmd.Flags().BoolVar(&assetNoWait, "no-wait", false, "no esperar a que termine el procesado")

	assetListCmd.Flags().StringVar(&listRed, "red", "", "solo los que siguen en rojo en esta plataforma")
	assetListCmd.Flags().StringVarP(&listKind, "kind", "k", "", "solo de este tipo")
	assetListCmd.Flags().StringVar(&listStatus, "status", "", "estado de revisión: wip, review, approved, changes_requested, in_game")
	assetListCmd.Flags().BoolVar(&listGame, "game", false, "solo los del juego de esta carpeta")
	assetListCmd.Flags().StringVarP(&listQuery, "query", "q", "", "texto en el nombre, la descripción o las etiquetas")
	assetListCmd.Flags().IntVar(&listLimit, "limit", 50, "cuántos como mucho (hasta 100)")
	assetSearchCmd.Flags().StringVarP(&listKind, "kind", "k", "", "solo de este tipo")

	assetPullCmd.Flags().StringVarP(&pullPlatform, "platform", "p", "", "plataforma: steam, playstation, switch, web")
	assetPullCmd.Flags().IntVar(&pullVersion, "version", 0, "versión (por defecto, la actual)")
	assetPullCmd.Flags().BoolVar(&pullOriginal, "original", false, "el archivo tal como se subió")
	assetPullCmd.Flags().StringVarP(&pullOut, "output", "o", "", "archivo o carpeta de destino")

	assetCmd.AddCommand(assetPushCmd, assetListCmd, assetSearchCmd, assetPullCmd)
	rootCmd.AddCommand(assetCmd)
}
