package commands

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/dp2005dario/GMS/cli/internal/api"
)

// fakeMuseum imita la API del museo de assets y el almacenamiento.
type fakeMuseum struct {
	server     *httptest.Server
	created    api.AssetCreate
	newVersion api.AssetFile
	stored     []byte
	completed  string
	polls      atomic.Int32
	finalState string // estado de la versión tras unas consultas: ready o failed
	download   []byte
	declared   int64
	query      string
}

func newFakeMuseum(t *testing.T) *fakeMuseum {
	t.Helper()
	f := &fakeMuseum{finalState: "ready"}
	mux := http.NewServeMux()
	ticket := func(w http.ResponseWriter, number int) {
		w.WriteHeader(http.StatusCreated)
		_ = json.NewEncoder(w).Encode(api.AssetTicket{
			Asset:     api.Asset{ID: "a1", Name: "Caballero", Slug: "caballero"},
			Version:   api.AssetVersion{Number: number, Status: "pending_upload"},
			UploadURL: f.server.URL + "/storage/a1?X-Amz-Signature=x",
		})
	}
	mux.HandleFunc("POST /api/v1/studios/s1/assets", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&f.created)
		ticket(w, 1)
	})
	mux.HandleFunc("POST /api/v1/studios/s1/assets/caballero/versions", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&f.newVersion)
		ticket(w, 2)
	})
	mux.HandleFunc("PUT /storage/a1", func(w http.ResponseWriter, r *http.Request) {
		f.stored, _ = io.ReadAll(r.Body)
	})
	mux.HandleFunc("POST /api/v1/studios/s1/assets/a1/versions/{n}/complete", func(w http.ResponseWriter, r *http.Request) {
		f.completed = r.PathValue("n")
		_ = json.NewEncoder(w).Encode(api.AssetVersion{Status: "pending"})
	})
	mux.HandleFunc("GET /api/v1/studios/s1/assets/a1", func(w http.ResponseWriter, r *http.Request) {
		status := "pending"
		if f.polls.Add(1) >= 3 {
			status = f.finalState
		}
		reason := "el archivo no es un modelo 3D"
		_ = json.NewEncoder(w).Encode(api.Asset{ID: "a1", Name: "Caballero", Slug: "caballero", Versions: []api.AssetVersion{
			{Number: 1, Status: status, Error: &reason},
		}})
	})
	mux.HandleFunc("GET /api/v1/studios/s1/assets/caballero/download", func(w http.ResponseWriter, r *http.Request) {
		f.query = r.URL.RawQuery
		_ = json.NewEncoder(w).Encode(api.AssetDownload{
			URL: f.server.URL + "/storage/lod0", Filename: "caballero-v1-switch.glb", Bytes: f.declared, Kind: "variant", Version: 1,
		})
	})
	mux.HandleFunc("GET /storage/lod0", func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write(f.download)
	})
	f.server = httptest.NewServer(mux)
	t.Cleanup(f.server.Close)
	return f
}

func (f *fakeMuseum) client() *api.Client {
	return api.New(f.server.URL, func(context.Context) (string, error) { return "token", nil })
}

func writeTemp(t *testing.T, name string, content []byte) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(path, content, 0o644); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestPushAssetRegistersUploadsAndCompletes(t *testing.T) {
	f := newFakeMuseum(t)
	content := []byte("glTF de prueba")
	path := writeTemp(t, "caballero_azul.glb", content)

	ticket, err := PushAsset(context.Background(), f.client(), "s1", path, AssetPushOptions{
		Kind: "character", Tags: []string{"héroe"}, GameID: "g1", License: "CC0",
	})
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(content)
	if f.created.SHA256 != hex.EncodeToString(sum[:]) || f.created.SizeBytes != int64(len(content)) {
		t.Errorf("registro inesperado: %+v", f.created)
	}
	if f.created.Name != "Caballero azul" || f.created.Filename != "caballero_azul.glb" || *f.created.GameID != "g1" {
		t.Errorf("nombre, archivo o juego inesperados: %+v", f.created)
	}
	if string(f.stored) != string(content) || f.completed != "1" || ticket.Version.Number != 1 {
		t.Errorf("subida o complete incorrectos: %q, complete=%s", f.stored, f.completed)
	}
}

func TestPushAssetToAnExistingOneUploadsANewVersion(t *testing.T) {
	f := newFakeMuseum(t)
	path := writeTemp(t, "caballero-v2.fbx", []byte("FBX"))
	if _, err := PushAsset(context.Background(), f.client(), "s1", path, AssetPushOptions{To: "caballero", Note: "Con animaciones"}); err != nil {
		t.Fatal(err)
	}
	if f.newVersion.Filename != "caballero-v2.fbx" || *f.newVersion.Note != "Con animaciones" || f.completed != "2" {
		t.Errorf("versión nueva inesperada: %+v (complete %s)", f.newVersion, f.completed)
	}
}

func TestPushAssetValidatesBeforeTouchingTheServer(t *testing.T) {
	client := api.New("http://no-existe.invalid", nil)
	cases := map[string]AssetPushOptions{
		"modelo.obj": {Kind: "prop"},
		"modelo.glb": {},
		"otro.glb":   {Kind: "planeta"},
	}
	for name, opts := range cases {
		path := writeTemp(t, name, []byte("x"))
		if _, err := PushAsset(context.Background(), client, "s1", path, opts); err == nil {
			t.Errorf("%s %+v: esperaba un error", name, opts)
		}
	}
}

func TestWaitProcessedPollsUntilReadyOrFailed(t *testing.T) {
	f := newFakeMuseum(t)
	asset, err := WaitProcessed(context.Background(), f.client(), "s1", "a1", 1, time.Millisecond, time.Second)
	if err != nil || asset.Versions[0].Status != "ready" || f.polls.Load() != 3 {
		t.Fatalf("esperaba ready tras 3 consultas: %v, %d", err, f.polls.Load())
	}

	f = newFakeMuseum(t)
	f.finalState = "failed"
	_, err = WaitProcessed(context.Background(), f.client(), "s1", "a1", 1, time.Millisecond, time.Second)
	if err == nil || !strings.Contains(err.Error(), "no es un modelo 3D") {
		t.Fatalf("esperaba el motivo del fallo, llegó %v", err)
	}
}

func TestPullAssetDownloadsThePlatformVariant(t *testing.T) {
	f := newFakeMuseum(t)
	f.download = []byte("glb optimizado para switch")
	f.declared = int64(len(f.download))
	dir := t.TempDir()

	link, out, err := PullAsset(context.Background(), f.client(), "s1", "caballero", "switch", 0, false, dir)
	if err != nil {
		t.Fatal(err)
	}
	got, _ := os.ReadFile(out)
	if string(got) != string(f.download) || filepath.Base(out) != "caballero-v1-switch.glb" || link.Kind != "variant" {
		t.Errorf("descarga inesperada: %s → %q", out, got)
	}
	if f.query != "platform=switch" {
		t.Errorf("parámetros enviados: %s", f.query)
	}
}

func TestPullAssetRejectsAnIncompleteDownload(t *testing.T) {
	f := newFakeMuseum(t)
	f.download = []byte("a medias")
	f.declared = 1000
	out := filepath.Join(t.TempDir(), "modelo.glb")
	if _, _, err := PullAsset(context.Background(), f.client(), "s1", "caballero", "web", 0, false, out); err == nil {
		t.Fatal("esperaba error por descarga incompleta")
	}
	if _, err := os.Stat(out); !os.IsNotExist(err) {
		t.Error("no debe quedar un archivo a medias con el nombre final")
	}
	if _, err := os.Stat(out + ".descargando"); !os.IsNotExist(err) {
		t.Error("tampoco el temporal")
	}
}

func TestAssetFormatting(t *testing.T) {
	if got := nameFromFile("capitan_tercios--v2.glb"); got != "Capitan tercios v2" {
		t.Errorf("nameFromFile: %q", got)
	}
	if got := number3(float64(979305)); got != "979.305" {
		t.Errorf("number3: %q", got)
	}
	if got := splitTags(" héroe, ,armadura "); len(got) != 2 || got[1] != "armadura" {
		t.Errorf("splitTags: %q", got)
	}
}

func TestPushAssetKnowsEveryKindAndItsFormats(t *testing.T) {
	client := api.New("http://no-existe.invalid", nil)
	wrong := map[string]AssetPushOptions{
		"golpe.glb":    {Kind: "audio"},
		"heroe.png":    {Kind: "character"},
		"icono.ktx2":   {Kind: "ui"},
		"runas.png":    {},
		"espada.glb":   {Kind: "weapon", Origin: "Blender 5"},
		"modelo.blend": {Kind: "prop"},
	}
	for name, opts := range wrong {
		path := writeTemp(t, name, []byte("x"))
		if _, err := PushAsset(context.Background(), client, "s1", path, opts); err == nil {
			t.Errorf("%s %+v: esperaba un error", name, opts)
		}
	}
}

func TestPushAssetSendsTheOriginAndInfersSounds(t *testing.T) {
	f := newFakeMuseum(t)
	path := writeTemp(t, "golpe-de-espada.wav", []byte("RIFF"))
	if _, err := PushAsset(context.Background(), f.client(), "s1", path, AssetPushOptions{}); err != nil {
		t.Fatal(err)
	}
	if f.created.Kind != "audio" || f.created.Origin == nil || *f.created.Origin != "cli" {
		t.Errorf("esperaba un sonido subido desde la CLI: %+v", f.created)
	}
	f = newFakeMuseum(t)
	path = writeTemp(t, "espada.glb", []byte("glTF"))
	if _, err := PushAsset(context.Background(), f.client(), "s1", path, AssetPushOptions{Kind: "weapon", Origin: "blender"}); err != nil {
		t.Fatal(err)
	}
	if *f.created.Origin != "blender" {
		t.Errorf("esperaba origen blender: %+v", f.created)
	}
}
