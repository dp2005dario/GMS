package store

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestAzurePut(t *testing.T) {
	var got struct {
		method, path, query, blobType string
		length                        int64
		body                          string
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		got.method, got.path, got.query = r.Method, r.URL.Path, r.URL.RawQuery
		got.blobType, got.length, got.body = r.Header.Get("x-ms-blob-type"), r.ContentLength, string(b)
		w.WriteHeader(http.StatusCreated)
	}))
	defer srv.Close()

	az, err := NewAzure(srv.URL+"/gms-copias?sv=2022-11-02&sp=cw&sig=secreto", srv.Client())
	if err != nil {
		t.Fatal(err)
	}
	if err := az.Put(context.Background(), "postgres/gms/20261204T023000Z.dump.age", strings.NewReader("abc"), 3); err != nil {
		t.Fatal(err)
	}
	if got.method != http.MethodPut || got.path != "/gms-copias/postgres/gms/20261204T023000Z.dump.age" {
		t.Fatalf("petición inesperada: %s %s", got.method, got.path)
	}
	if got.query != "sv=2022-11-02&sp=cw&sig=secreto" {
		t.Fatalf("la firma SAS no se conservó: %q", got.query)
	}
	if got.blobType != "BlockBlob" || got.length != 3 || got.body != "abc" {
		t.Fatalf("cabeceras o cuerpo incorrectos: %+v", got)
	}
}

func TestAzureErrorsDoNotLeakTheSignature(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusForbidden)
		io.WriteString(w, "AuthenticationFailed")
	}))
	defer srv.Close()
	az, _ := NewAzure(srv.URL+"/c?sig=supersecreto", srv.Client())
	err := az.Put(context.Background(), "x", strings.NewReader("a"), 1)
	if err == nil || !strings.Contains(err.Error(), "403") {
		t.Fatalf("se esperaba un error 403, llegó %v", err)
	}
	if strings.Contains(err.Error(), "supersecreto") {
		t.Fatal("el error contiene la firma SAS")
	}

	srv.Close() // ahora falla la conexión: el error de red incluye la URL
	err = az.Put(context.Background(), "x", strings.NewReader("a"), 1)
	if err == nil || strings.Contains(err.Error(), "supersecreto") {
		t.Fatalf("el error de red contiene la firma SAS: %v", err)
	}
}

func TestAzureRejectsBadInput(t *testing.T) {
	if _, err := NewAzure("https://cuenta.blob.core.windows.net/c", nil); err == nil {
		t.Fatal("una URL sin firma SAS debe rechazarse")
	}
	az, _ := NewAzure("https://cuenta.blob.core.windows.net/c?sig=x", nil)
	if err := az.Put(context.Background(), "x", strings.NewReader(""), -1); err == nil {
		t.Fatal("sin tamaño no se puede subir a Azure")
	}
}
