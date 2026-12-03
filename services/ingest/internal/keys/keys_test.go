package keys

import "testing"

func TestParse(t *testing.T) {
	if h, ok := Parse("gms_prod_0190aaaa0000700080000000000000aa_secreto_con_guiones"); !ok || h != "0190aaaa0000700080000000000000aa" {
		t.Fatalf("Parse = %q %v", h, ok)
	}
	for _, bad := range []string{"", "gms_prod", "xx_prod_0190aaaa0000700080000000000000aa_s", "gms_prod_nohex_s", "gms_prod_0190aaaa0000700080000000000000aa_"} {
		if _, ok := Parse(bad); ok {
			t.Errorf("%q no debería ser válida", bad)
		}
	}
	if uuidFromHex("0190aaaa0000700080000000000000aa") != "0190aaaa-0000-7000-8000-0000000000aa" {
		t.Fatal("uuid mal formado")
	}
}

func TestHashMatchesTheAPI(t *testing.T) {
	// hashlib.sha256(b"gms_prod_x").hexdigest()
	if Hash("gms_prod_x") != "6f4441e6f0edc36606725657c979cbe20bf3d6fe9082cee6d51edc6835b799a0" {
		t.Fatal("hash inesperado")
	}
}
