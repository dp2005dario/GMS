// Package crypt cifra las copias con age (https://age-encryption.org).
//
// Se cifra con la clave PÚBLICA: el servicio puede hacer copias aunque no tenga la privada.
// La privada solo hace falta para comprobar y restaurar. age autentica cada bloque de 64 KB:
// una copia alterada o cortada no se descifra «a medias», da error.
package crypt

import (
	"errors"
	"fmt"
	"io"
	"strings"

	"filippo.io/age"
)

// Encrypt devuelve un escritor que cifra hacia dst. Hay que cerrarlo para escribir el último bloque.
func Encrypt(dst io.Writer, recipients string) (io.WriteCloser, error) {
	rs, err := age.ParseRecipients(strings.NewReader(recipients))
	if err != nil {
		return nil, fmt.Errorf("clave pública de age no válida: %w", err)
	}
	return age.Encrypt(dst, rs...)
}

// Decrypt devuelve un lector con el contenido en claro de src.
func Decrypt(src io.Reader, identities string) (io.Reader, error) {
	ids, err := age.ParseIdentities(strings.NewReader(identities))
	if err != nil {
		return nil, fmt.Errorf("clave privada de age no válida: %w", err)
	}
	r, err := age.Decrypt(src, ids...)
	if err != nil {
		var noMatch *age.NoIdentityMatchError
		if errors.As(err, &noMatch) {
			return nil, errors.New("la clave privada no corresponde a la pública con la que se cifró esta copia")
		}
		return nil, fmt.Errorf("no se pudo descifrar la copia: %w", err)
	}
	return r, nil
}

// GenerateKey crea un par de claves nuevo: la privada (AGE-SECRET-KEY-…) y la pública (age1…).
func GenerateKey() (identity, recipient string, err error) {
	id, err := age.GenerateX25519Identity()
	if err != nil {
		return "", "", err
	}
	return id.String(), id.Recipient().String(), nil
}
