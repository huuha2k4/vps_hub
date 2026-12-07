package updater

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/pem"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestSignedRelease(t *testing.T) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	key, err := x509.MarshalPKIXPublicKey(pub)
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	write := func(name string, data []byte) string {
		t.Helper()
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, data, 0600); err != nil {
			t.Fatal(err)
		}
		return path
	}
	asset := "vpshub-agent-linux-amd64"
	binary := []byte("fixture")
	manifest := []byte(fmt.Sprintf("%x  %s\n", sha256.Sum256(binary), asset))
	keyPath := write("key", pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: key}))
	sum := write("sums", manifest)
	sig := write("signature", ed25519.Sign(priv, manifest))
	path := write("binary", binary)
	if err := Verify(keyPath, sum, sig, path, asset); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("tampered"), 0600); err != nil {
		t.Fatal(err)
	}
	if Verify(keyPath, sum, sig, path, asset) == nil {
		t.Fatal("tampered binary accepted")
	}
	if Verify(keyPath, sum, write("wrong-signature", []byte("wrong")), path, asset) == nil {
		t.Fatal("invalid signature accepted")
	}
}
