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
	"testing"

	"github.com/dp2005dario/GMS/cli/internal/api"
)

// Servidor falso que imita la API de GMS y el almacenamiento S3.
func fakeGMS(t *testing.T) (*httptest.Server, *[]byte, *api.BuildCreate) {
	t.Helper()
	var stored []byte
	var registered api.BuildCreate
	mux := http.NewServeMux()
	var server *httptest.Server
	mux.HandleFunc("POST /api/v1/studios/s1/games/g1/builds", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer token-de-prueba" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		_ = json.NewDecoder(r.Body).Decode(&registered)
		w.WriteHeader(http.StatusCreated)
		_ = json.NewEncoder(w).Encode(api.UploadTicket{
			Build:     api.Build{ID: "b1", Number: 7, Status: "pending_upload"},
			UploadURL: server.URL + "/storage/b1?X-Amz-Signature=x",
			Method:    "PUT",
			ExpiresIn: 900,
		})
	})
	mux.HandleFunc("PUT /storage/b1", func(w http.ResponseWriter, r *http.Request) {
		stored, _ = io.ReadAll(r.Body)
	})
	mux.HandleFunc("POST /api/v1/studios/s1/games/g1/builds/b1/complete", func(w http.ResponseWriter, r *http.Request) {
		status := "uploaded"
		if int64(len(stored)) != registered.SizeBytes {
			w.WriteHeader(http.StatusUnprocessableEntity)
			_ = json.NewEncoder(w).Encode(map[string]string{"detail": "tamaño distinto"})
			return
		}
		_ = json.NewEncoder(w).Encode(api.Build{ID: "b1", Number: 7, Status: status, SizeBytes: int64(len(stored))})
	})
	server = httptest.NewServer(mux)
	t.Cleanup(server.Close)
	return server, &stored, &registered
}

func TestPushBuildRegistersUploadsAndCompletes(t *testing.T) {
	server, stored, registered := fakeGMS(t)
	content := []byte("contenido de una build de prueba")
	path := filepath.Join(t.TempDir(), "juego.zip")
	if err := os.WriteFile(path, content, 0o644); err != nil {
		t.Fatal(err)
	}
	client := api.New(server.URL, func(context.Context) (string, error) { return "token-de-prueba", nil })

	build, err := PushBuild(context.Background(), client, "s1", "g1", path, PushOptions{
		Platform: "steam", Version: "0.4.2", Commit: "abc1234", Branch: "main",
	})
	if err != nil {
		t.Fatalf("PushBuild: %v", err)
	}
	sum := sha256.Sum256(content)
	if registered.SHA256 != hex.EncodeToString(sum[:]) {
		t.Errorf("hash enviado %s, esperado %x", registered.SHA256, sum)
	}
	if registered.SizeBytes != int64(len(content)) || *registered.Version != "0.4.2" || *registered.Branch != "main" {
		t.Errorf("registro inesperado: %+v", registered)
	}
	if string(*stored) != string(content) {
		t.Errorf("el almacenamiento recibió %q", *stored)
	}
	if build.Status != "uploaded" || build.Number != 7 {
		t.Errorf("build final inesperada: %+v", build)
	}
}

func TestPushBuildRequiresPlatform(t *testing.T) {
	_, err := PushBuild(context.Background(), api.New("http://x", nil), "s1", "g1", "x", PushOptions{})
	if err == nil {
		t.Fatal("esperaba error sin plataforma")
	}
}

func TestDetachedHeadIsNotSentAsBranch(t *testing.T) {
	server, _, registered := fakeGMS(t)
	path := filepath.Join(t.TempDir(), "b.bin")
	_ = os.WriteFile(path, []byte("x"), 0o644)
	client := api.New(server.URL, func(context.Context) (string, error) { return "token-de-prueba", nil })
	if _, err := PushBuild(context.Background(), client, "s1", "g1", path, PushOptions{Platform: "web", Branch: "HEAD"}); err != nil {
		t.Fatal(err)
	}
	if registered.Branch != nil {
		t.Errorf("no debería enviar «HEAD» como rama")
	}
}

func TestStatusLabelSaysPurgedBuildsWereFreed(t *testing.T) {
	cases := map[string]string{"uploaded": "subida", "failed": "fallida", "purged": "liberada", "pending_upload": "pendiente"}
	for status, want := range cases {
		if got := statusLabel(status); got != want {
			t.Errorf("statusLabel(%q) = %q, quería %q", status, got, want)
		}
	}
}
