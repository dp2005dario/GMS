package upload

import "testing"

func TestHumanBytes(t *testing.T) {
	cases := map[int64]string{25: "25 B", 1536: "1.5 KB", 5 * 1024 * 1024 * 1024: "5.0 GB"}
	for in, want := range cases {
		if got := HumanBytes(in); got != want {
			t.Errorf("HumanBytes(%d) = %s, quiero %s", in, got, want)
		}
	}
}
