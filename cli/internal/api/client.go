// Package api es el cliente HTTP de la API de GMS.
package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// TokenSource devuelve un token de acceso válido.
type TokenSource func(ctx context.Context) (string, error)

// Client habla con la API de GMS en `<server>/api`.
type Client struct {
	Server string
	Token  TokenSource
	HTTP   *http.Client
}

// Error es un error devuelto por la API, con su mensaje en español.
type Error struct {
	Status int
	Detail string
}

func (e *Error) Error() string { return e.Detail }

// New crea un cliente.
func New(server string, token TokenSource) *Client {
	return &Client{
		Server: strings.TrimRight(server, "/"),
		Token:  token,
		HTTP:   &http.Client{Timeout: 30 * time.Second},
	}
}

// Do envía una petición JSON y decodifica la respuesta en out (si no es nil).
func (c *Client) Do(ctx context.Context, method, path string, body, out any) error {
	var reader io.Reader
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			return err
		}
		reader = bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.Server+"/api"+path, reader)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.Token != nil {
		token, err := c.Token(ctx)
		if err != nil {
			return err
		}
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return fmt.Errorf("no se pudo conectar con GMS en %s: %w", c.Server, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return decodeError(resp)
	}
	if out == nil {
		return nil
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

func decodeError(resp *http.Response) error {
	var payload struct {
		Detail json.RawMessage `json:"detail"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&payload)
	detail := ""
	var text string
	if json.Unmarshal(payload.Detail, &text) == nil {
		detail = text
	} else if len(payload.Detail) > 0 {
		detail = string(payload.Detail) // errores de validación: lista de campos
	}
	if detail == "" {
		detail = http.StatusText(resp.StatusCode)
	}
	if resp.StatusCode == http.StatusUnauthorized {
		detail += " (ejecuta «gms login»)"
	}
	return &Error{Status: resp.StatusCode, Detail: detail}
}

// IsNotFound indica si el error es un 404 de la API.
func IsNotFound(err error) bool {
	var apiErr *Error
	return errors.As(err, &apiErr) && apiErr.Status == http.StatusNotFound
}

// --- Tipos de la API ---

type Config struct {
	OIDCIssuer  string `json:"oidc_issuer"`
	CLIClientID string `json:"cli_client_id"`
}

type User struct {
	ID          string `json:"id"`
	Email       string `json:"email"`
	DisplayName string `json:"display_name"`
}

type Studio struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Slug string `json:"slug"`
	Role string `json:"role"`
}

type Game struct {
	ID        string   `json:"id"`
	StudioID  string   `json:"studio_id"`
	Name      string   `json:"name"`
	Slug      string   `json:"slug"`
	Engine    *string  `json:"engine"`
	Platforms []string `json:"platforms"`
}

type Build struct {
	ID          string     `json:"id"`
	Number      int        `json:"number"`
	Platform    string     `json:"platform"`
	Version     *string    `json:"version"`
	CommitSHA   *string    `json:"commit_sha"`
	Branch      *string    `json:"branch"`
	Status      string     `json:"status"`
	SizeBytes   int64      `json:"size_bytes"`
	SHA256      string     `json:"sha256"`
	CreatedAt   time.Time  `json:"created_at"`
	UploadedAt  *time.Time `json:"uploaded_at"`
	DownloadURL *string    `json:"download_url"`
}

type BuildCreate struct {
	Platform  string  `json:"platform"`
	SizeBytes int64   `json:"size_bytes"`
	SHA256    string  `json:"sha256"`
	Version   *string `json:"version,omitempty"`
	CommitSHA *string `json:"commit_sha,omitempty"`
	Branch    *string `json:"branch,omitempty"`
}

type UploadTicket struct {
	Build     Build  `json:"build"`
	UploadURL string `json:"upload_url"`
	Method    string `json:"method"`
	ExpiresIn int    `json:"expires_in"`
}

type GameCreate struct {
	Name      string   `json:"name"`
	Engine    *string  `json:"engine,omitempty"`
	Platforms []string `json:"platforms"`
}

// BugReport es un reporte de bug enviado desde el juego, con su repetición exacta.
type BugReport struct {
	ID            string         `json:"id"`
	Number        int            `json:"number"`
	Title         string         `json:"title"`
	Description   *string        `json:"description"`
	Severity      string         `json:"severity"`
	Status        string         `json:"status"`
	Environment   string         `json:"environment"`
	Reporter      *string        `json:"reporter"`
	ConfigVersion *int           `json:"config_version"`
	GameKind      *string        `json:"game_kind"`
	Frames        int            `json:"frames"`
	ReplayHash    string         `json:"replay_hash"`
	Client        map[string]any `json:"client"`
	CreatedAt     time.Time      `json:"created_at"`
	ScreenshotURL *string        `json:"screenshot_url"`
}
