package crypt

import (
	"bytes"
	"io"
	"strings"
	"testing"
)

func encrypt(t *testing.T, recipient string, plain []byte) []byte {
	t.Helper()
	var out bytes.Buffer
	w, err := Encrypt(&out, recipient)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.Write(plain); err != nil {
		t.Fatal(err)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

func TestRoundTrip(t *testing.T) {
	id, rcpt, err := GenerateKey()
	if err != nil {
		t.Fatal(err)
	}
	plain := bytes.Repeat([]byte("crónica encadenada "), 20000) // varios bloques de 64 KB
	sealed := encrypt(t, rcpt, plain)
	if bytes.Contains(sealed, []byte("crónica")) {
		t.Fatal("el texto en claro aparece en la copia cifrada")
	}
	r, err := Decrypt(bytes.NewReader(sealed), id)
	if err != nil {
		t.Fatal(err)
	}
	got, err := io.ReadAll(r)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, plain) {
		t.Fatal("el contenido descifrado no coincide")
	}
}

func TestWrongKeyIsRejected(t *testing.T) {
	_, rcpt, _ := GenerateKey()
	other, _, _ := GenerateKey()
	sealed := encrypt(t, rcpt, []byte("hola"))
	_, err := Decrypt(bytes.NewReader(sealed), other)
	if err == nil || !strings.Contains(err.Error(), "no corresponde") {
		t.Fatalf("se esperaba un error de clave incorrecta, llegó %v", err)
	}
}

func TestTamperedCopyFails(t *testing.T) {
	id, rcpt, _ := GenerateKey()
	sealed := encrypt(t, rcpt, bytes.Repeat([]byte("x"), 200_000))
	sealed[len(sealed)-100] ^= 1 // un solo bit cambiado al final

	r, err := Decrypt(bytes.NewReader(sealed), id)
	if err != nil {
		t.Fatal(err) // la cabecera sigue intacta
	}
	if _, err := io.ReadAll(r); err == nil {
		t.Fatal("una copia alterada se ha descifrado sin error")
	}
}

func TestTruncatedCopyFails(t *testing.T) {
	id, rcpt, _ := GenerateKey()
	sealed := encrypt(t, rcpt, bytes.Repeat([]byte("x"), 200_000))
	r, err := Decrypt(bytes.NewReader(sealed[:len(sealed)-70_000]), id)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := io.ReadAll(r); err == nil {
		t.Fatal("una copia cortada se ha descifrado sin error")
	}
}

func TestInvalidKeys(t *testing.T) {
	if _, err := Encrypt(io.Discard, "no-es-una-clave"); err == nil {
		t.Fatal("se esperaba error con una clave pública no válida")
	}
	if _, err := Decrypt(strings.NewReader(""), "tampoco"); err == nil {
		t.Fatal("se esperaba error con una clave privada no válida")
	}
}
