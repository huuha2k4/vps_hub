package updater

import (
	"bufio"
	"bytes"
	"crypto/ed25519"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/x509"
	"encoding/hex"
	"encoding/pem"
	"errors"
	"io"
	"os"
	"strings"
)

func readBounded(path string, max int64) ([]byte, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, errors.New("cannot open release material")
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, max+1))
	if err != nil || int64(len(data)) > max {
		return nil, errors.New("invalid release material size")
	}
	return data, nil
}

// Verify authenticates the manifest before trusting the checksum of the selected architecture.
func Verify(keyPath, manifestPath, signaturePath, binaryPath, asset string) error {
	key, err := readBounded(keyPath, 4096)
	if err != nil {
		return err
	}
	block, _ := pem.Decode(key)
	if block == nil {
		return errors.New("invalid release public key")
	}
	parsed, err := x509.ParsePKIXPublicKey(block.Bytes)
	public, ok := parsed.(ed25519.PublicKey)
	if err != nil || !ok {
		return errors.New("release public key must be Ed25519")
	}
	manifest, err := readBounded(manifestPath, 16*1024)
	if err != nil {
		return err
	}
	signature, err := readBounded(signaturePath, ed25519.SignatureSize)
	if err != nil || !ed25519.Verify(public, manifest, signature) {
		return errors.New("invalid release signature")
	}
	var expected []byte
	scanner := bufio.NewScanner(bytes.NewReader(manifest))
	for scanner.Scan() {
		fields := strings.Fields(scanner.Text())
		if len(fields) != 2 || fields[1] != asset {
			continue
		}
		if expected != nil {
			return errors.New("duplicate asset checksum")
		}
		expected, err = hex.DecodeString(fields[0])
		if err != nil || len(expected) != sha256.Size {
			return errors.New("invalid asset checksum")
		}
	}
	if expected == nil || scanner.Err() != nil {
		return errors.New("asset checksum missing")
	}
	file, err := os.Open(binaryPath)
	if err != nil {
		return errors.New("cannot open downloaded agent")
	}
	defer file.Close()
	digest := sha256.New()
	const maxSize = 32 * 1024 * 1024
	size, err := io.Copy(digest, io.LimitReader(file, maxSize+1))
	if err != nil || size == 0 || size > maxSize || subtle.ConstantTimeCompare(expected, digest.Sum(nil)) != 1 {
		return errors.New("invalid agent binary checksum or size")
	}
	return nil
}
