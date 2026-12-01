// Package project lee y escribe `gms.yaml`, el archivo que enlaza una carpeta con un juego de GMS.
package project

import (
	"errors"
	"os"
	"path/filepath"

	"gopkg.in/yaml.v3"
)

// FileName es el nombre del archivo de proyecto.
const FileName = "gms.yaml"

// ErrNotFound indica que no hay gms.yaml en esta carpeta ni en sus padres.
var ErrNotFound = errors.New("esta carpeta no está conectada a GMS: ejecuta «gms init»")

// Project describe a qué estudio y juego pertenece la carpeta.
type Project struct {
	Server   string `yaml:"server"`
	StudioID string `yaml:"studio_id"`
	Studio   string `yaml:"studio"`
	GameID   string `yaml:"game_id"`
	Game     string `yaml:"game"`
}

// Find busca gms.yaml desde dir hacia arriba, como hace git con .git.
func Find(dir string) (*Project, string, error) {
	for {
		path := filepath.Join(dir, FileName)
		data, err := os.ReadFile(path)
		if err == nil {
			var p Project
			if err := yaml.Unmarshal(data, &p); err != nil {
				return nil, "", err
			}
			return &p, path, nil
		}
		if !errors.Is(err, os.ErrNotExist) {
			return nil, "", err
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return nil, "", ErrNotFound
		}
		dir = parent
	}
}

// Write guarda gms.yaml en dir.
func Write(dir string, p *Project) (string, error) {
	data, err := yaml.Marshal(p)
	if err != nil {
		return "", err
	}
	header := []byte("# Carpeta conectada a GMS · Game Management System\n")
	path := filepath.Join(dir, FileName)
	return path, os.WriteFile(path, append(header, data...), 0o644)
}
