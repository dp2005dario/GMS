package commands

import (
	"strings"
	"testing"
)

func TestStagesBarMarksTheCurrentStage(t *testing.T) {
	bar := stagesBar(rollout{Stages: []int{5, 25, 100}, Stage: 1})
	if !strings.Contains(bar, "[25%]") || strings.Contains(bar, "[5%]") {
		t.Fatalf("barra = %q", bar)
	}
}
