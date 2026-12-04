package store

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path"
	"strings"
	"time"
)

// Azure sube una réplica a un contenedor de Azure Blob Storage con una URL SAS.
//
// No usa el SDK: una subida es un único PUT (hasta 5.000 MiB por blob, de sobra para estas copias).
// La SAS solo debería permitir crear y escribir (sp=cw): si alguien la roba, no puede leer ni borrar.
// El borrado de réplicas viejas lo hace una regla de ciclo de vida del propio Azure, no este servicio.
type Azure struct {
	container *url.URL
	client    *http.Client
}

const azureMaxBlob = 5000 << 20

func NewAzure(sasURL string, client *http.Client) (*Azure, error) {
	u, err := url.Parse(sasURL)
	if err != nil || u.Scheme == "" || u.Host == "" || u.RawQuery == "" {
		return nil, fmt.Errorf("la URL SAS de Azure no es válida: debe ser https://cuenta.blob.core.windows.net/contenedor?sv=…")
	}
	if client == nil {
		client = &http.Client{Timeout: 30 * time.Minute}
	}
	return &Azure{container: u, client: client}, nil
}

// Put sube un blob. Azure exige conocer el tamaño de antemano.
func (a *Azure) Put(ctx context.Context, key string, r io.Reader, size int64) error {
	if size < 0 {
		return fmt.Errorf("para subir a Azure hace falta el tamaño de %s", key)
	}
	if size > azureMaxBlob {
		return fmt.Errorf("%s ocupa %d bytes: supera el máximo de un PUT a Azure (5.000 MiB)", key, size)
	}
	u := *a.container
	u.Path = path.Join(u.Path, key)
	u.RawPath = ""
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, u.String(), r)
	if err != nil {
		return err
	}
	req.ContentLength = size
	req.Header.Set("x-ms-blob-type", "BlockBlob")
	req.Header.Set("x-ms-version", "2021-08-06")
	req.Header.Set("Content-Type", "application/octet-stream")
	resp, err := a.client.Do(req)
	if err != nil {
		return fmt.Errorf("no se pudo subir %s a Azure: %s", key, redact(err.Error()))
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusCreated {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 2048))
		return fmt.Errorf("Azure respondió %d al subir %s: %s", resp.StatusCode, key, strings.TrimSpace(string(body)))
	}
	return nil
}

// redact quita la firma SAS de los mensajes de error: no debe acabar en los registros.
func redact(s string) string {
	if i := strings.Index(s, "?"); i >= 0 {
		end := strings.IndexAny(s[i:], " \"")
		if end < 0 {
			return s[:i] + "?…"
		}
		return s[:i] + "?…" + s[i+end:]
	}
	return s
}
