// Package upload calcula hashes y sube archivos a URLs firmadas mostrando el progreso.
package upload

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"os"
	"time"
)

// HashFile devuelve el tamaño y el SHA-256 de un archivo, leyéndolo por partes (sirve para builds de GB).
func HashFile(path string) (int64, string, error) {
	file, err := os.Open(path)
	if err != nil {
		return 0, "", err
	}
	defer file.Close()
	hasher := sha256.New()
	size, err := io.Copy(hasher, file)
	if err != nil {
		return 0, "", err
	}
	return size, hex.EncodeToString(hasher.Sum(nil)), nil
}

// Progress recibe los bytes enviados y el total.
type Progress func(sent, total int64)

type countingReader struct {
	reader   io.Reader
	sent     int64
	total    int64
	progress Progress
	last     time.Time
}

func (c *countingReader) Read(p []byte) (int, error) {
	n, err := c.reader.Read(p)
	c.sent += int64(n)
	if c.progress != nil && (time.Since(c.last) > 100*time.Millisecond || err == io.EOF) {
		c.last = time.Now()
		c.progress(c.sent, c.total)
	}
	return n, err
}

// Put sube el archivo con un PUT a la URL firmada.
func Put(ctx context.Context, client *http.Client, url, path string, progress Progress) error {
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return err
	}
	body := &countingReader{reader: file, total: info.Size(), progress: progress}
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, url, body)
	if err != nil {
		return err
	}
	req.ContentLength = info.Size()
	req.Header.Set("Content-Type", "application/octet-stream")
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("no se pudo subir el archivo: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		detail, _ := io.ReadAll(io.LimitReader(resp.Body, 500))
		return fmt.Errorf("el almacenamiento rechazó la subida (HTTP %d): %s", resp.StatusCode, detail)
	}
	if progress != nil {
		progress(info.Size(), info.Size())
	}
	return nil
}

// HumanBytes formatea un tamaño: 1536 → "1.5 KB".
func HumanBytes(n int64) string {
	const unit = 1024
	if n < unit {
		return fmt.Sprintf("%d B", n)
	}
	div, exp := int64(unit), 0
	for m := n / unit; m >= unit; m /= unit {
		div *= unit
		exp++
	}
	return fmt.Sprintf("%.1f %cB", float64(n)/float64(div), "KMGTPE"[exp])
}
