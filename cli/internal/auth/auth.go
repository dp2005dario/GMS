// Package auth inicia sesión contra Keycloak con el flujo de dispositivo (RFC 8628)
// y guarda las credenciales en el directorio de configuración del usuario.
package auth

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Credentials es lo que se guarda en disco tras `gms login`.
type Credentials struct {
	Server       string    `json:"server"`
	Issuer       string    `json:"issuer"`
	ClientID     string    `json:"client_id"`
	AccessToken  string    `json:"access_token"`
	RefreshToken string    `json:"refresh_token"`
	ExpiresAt    time.Time `json:"expires_at"`
}

// ErrNotLoggedIn indica que no hay sesión guardada.
var ErrNotLoggedIn = errors.New("no has iniciado sesión: ejecuta «gms login»")

// DeviceCode es la respuesta de Keycloak al iniciar el flujo de dispositivo.
type DeviceCode struct {
	DeviceCode              string `json:"device_code"`
	UserCode                string `json:"user_code"`
	VerificationURI         string `json:"verification_uri"`
	VerificationURIComplete string `json:"verification_uri_complete"`
	ExpiresIn               int    `json:"expires_in"`
	Interval                int    `json:"interval"`
}

type tokenResponse struct {
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token"`
	ExpiresIn    int    `json:"expires_in"`
	Error        string `json:"error"`
	Description  string `json:"error_description"`
}

var httpClient = &http.Client{Timeout: 15 * time.Second}

// Path devuelve la ruta del archivo de credenciales.
func Path() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "gms", "credentials.json"), nil
}

// Load lee las credenciales guardadas.
func Load() (*Credentials, error) {
	path, err := Path()
	if err != nil {
		return nil, err
	}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, ErrNotLoggedIn
	}
	if err != nil {
		return nil, err
	}
	var creds Credentials
	if err := json.Unmarshal(data, &creds); err != nil {
		return nil, fmt.Errorf("credenciales dañadas, vuelve a iniciar sesión: %w", err)
	}
	return &creds, nil
}

// Save guarda las credenciales con permisos 0600 (solo tu usuario puede leerlas).
func Save(creds *Credentials) error {
	path, err := Path()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(creds, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, data, 0o600)
}

// Delete borra las credenciales locales.
func Delete() error {
	path, err := Path()
	if err != nil {
		return err
	}
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

// StartDevice pide a Keycloak un código para que el usuario lo confirme en el navegador.
func StartDevice(ctx context.Context, issuer, clientID string) (*DeviceCode, error) {
	form := url.Values{"client_id": {clientID}, "scope": {"openid email profile offline_access"}}
	var out DeviceCode
	if err := postForm(ctx, issuer+"/protocol/openid-connect/auth/device", form, &out); err != nil {
		return nil, err
	}
	if out.Interval <= 0 {
		out.Interval = 5
	}
	return &out, nil
}

// WaitForApproval consulta a Keycloak hasta que el usuario aprueba el código, lo rechaza o caduca.
func WaitForApproval(ctx context.Context, server, issuer, clientID string, device *DeviceCode) (*Credentials, error) {
	interval := time.Duration(device.Interval) * time.Second
	deadline := time.Now().Add(time.Duration(device.ExpiresIn) * time.Second)
	form := url.Values{
		"grant_type":  {"urn:ietf:params:oauth:grant-type:device_code"},
		"client_id":   {clientID},
		"device_code": {device.DeviceCode},
	}
	for time.Now().Before(deadline) {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(interval):
		}
		token, err := requestToken(ctx, issuer, form)
		if err != nil {
			return nil, err
		}
		switch token.Error {
		case "":
			return toCredentials(server, issuer, clientID, token), nil
		case "authorization_pending":
			continue
		case "slow_down":
			interval += 5 * time.Second
		case "access_denied":
			return nil, errors.New("has rechazado el inicio de sesión")
		case "expired_token":
			return nil, errors.New("el código ha caducado, vuelve a ejecutar «gms login»")
		default:
			return nil, fmt.Errorf("keycloak: %s %s", token.Error, token.Description)
		}
	}
	return nil, errors.New("el código ha caducado, vuelve a ejecutar «gms login»")
}

// AccessToken devuelve un token válido, renovándolo con el refresh token si está a punto de caducar.
func AccessToken(ctx context.Context, creds *Credentials) (string, error) {
	if time.Until(creds.ExpiresAt) > 30*time.Second {
		return creds.AccessToken, nil
	}
	if creds.RefreshToken == "" {
		return "", errors.New("la sesión ha caducado: ejecuta «gms login»")
	}
	form := url.Values{
		"grant_type":    {"refresh_token"},
		"client_id":     {creds.ClientID},
		"refresh_token": {creds.RefreshToken},
	}
	token, err := requestToken(ctx, creds.Issuer, form)
	if err != nil {
		return "", err
	}
	if token.Error != "" {
		return "", errors.New("la sesión ha caducado: ejecuta «gms login»")
	}
	*creds = *toCredentials(creds.Server, creds.Issuer, creds.ClientID, token)
	if err := Save(creds); err != nil {
		return "", err
	}
	return creds.AccessToken, nil
}

func toCredentials(server, issuer, clientID string, t *tokenResponse) *Credentials {
	return &Credentials{
		Server:       server,
		Issuer:       issuer,
		ClientID:     clientID,
		AccessToken:  t.AccessToken,
		RefreshToken: t.RefreshToken,
		ExpiresAt:    time.Now().Add(time.Duration(t.ExpiresIn) * time.Second),
	}
}

func requestToken(ctx context.Context, issuer string, form url.Values) (*tokenResponse, error) {
	var out tokenResponse
	err := postForm(ctx, issuer+"/protocol/openid-connect/token", form, &out)
	var httpErr *statusError
	if errors.As(err, &httpErr) && out.Error != "" {
		// Keycloak responde 400 con {"error": "authorization_pending"} mientras esperamos.
		return &out, nil
	}
	return &out, err
}

type statusError struct{ code int }

func (e *statusError) Error() string { return fmt.Sprintf("respuesta HTTP %d", e.code) }

func postForm(ctx context.Context, endpoint string, form url.Values, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(form.Encode()))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("no se pudo conectar con el servidor de identidad: %w", err)
	}
	defer resp.Body.Close()
	decodeErr := json.NewDecoder(resp.Body).Decode(out)
	if resp.StatusCode >= 400 {
		return &statusError{resp.StatusCode}
	}
	return decodeErr
}
