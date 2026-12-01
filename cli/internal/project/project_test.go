package project

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestFindWalksUpLikeGit(t *testing.T) {
	root := t.TempDir()
	if _, err := Write(root, &Project{Server: "http://localhost:8090", GameID: "g1", Game: "ecos"}); err != nil {
		t.Fatal(err)
	}
	nested := filepath.Join(root, "assets", "modelos")
	_ = os.MkdirAll(nested, 0o755)
	p, _, err := Find(nested)
	if err != nil || p.GameID != "g1" || p.Game != "ecos" {
		t.Fatalf("Find = %+v, %v", p, err)
	}
}

func TestFindReportsMissingProject(t *testing.T) {
	if _, _, err := Find(t.TempDir()); !errors.Is(err, ErrNotFound) {
		t.Fatalf("esperaba ErrNotFound, obtuve %v", err)
	}
}
