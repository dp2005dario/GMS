package commands

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/dp2005dario/GMS/cli/internal/api"
)

func TestTruncateKeepsAccents(t *testing.T) {
	if got := truncate("Atraviesa el muro en la curva", 10); got != "Atraviesa…" {
		t.Fatalf("truncate = %q", got)
	}
	if got := truncate("corto", 10); got != "corto" {
		t.Fatalf("truncate = %q", got)
	}
}

func TestReproduceDownloadsReplay(t *testing.T) {
	replay := `{"v":1,"game":"racing","endFrame":1800,"finalHash":"abc"}`
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/reports/7/replay"):
			w.Write([]byte(replay))
		case strings.HasSuffix(r.URL.Path, "/reports/7"):
			json.NewEncoder(w).Encode(api.BugReport{Number: 7, Title: "Choque fantasma", Severity: "high", Frames: 1200})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "gms.yaml"), []byte("server: "+srv.URL+"\nstudio_id: s\nstudio: cronos\ngame_id: g\ngame: circuito\n"), 0o644)
	wd, _ := os.Getwd()
	defer os.Chdir(wd)
	os.Chdir(dir)
	t.Setenv("GMS_TOKEN", "test")
	t.Setenv("GMS_SERVER", srv.URL)

	reproduceOut = filepath.Join(dir, "bugs")
	reproduceOpen = false
	reproduceCmd.SetContext(context.Background())
	if err := reproduceCmd.RunE(reproduceCmd, []string{"#7"}); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(dir, "bugs", "bug-7.replay.json"))
	if err != nil || string(data) != replay {
		t.Fatalf("repetición guardada = %q, %v", data, err)
	}
}
