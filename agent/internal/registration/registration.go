package registration

import (
	"bufio"
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"

	"vpshub/agent/internal/client"
	"vpshub/agent/internal/config"
)

func Register(ctx context.Context, backend *client.Client, identityFile, version string, input io.Reader) error {
	if _, err := os.Stat(identityFile); !errors.Is(err, os.ErrNotExist) {
		return errors.New("identity already exists or cannot be checked")
	}
	// Reserve the enrollment locally before consuming a one-time credential.
	lock, err := os.OpenFile(filepath.Join(filepath.Dir(identityFile), ".enrollment.lock"), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return errors.New("enrollment already running or state directory not writable")
	}
	lock.Close()
	defer os.Remove(lock.Name())
	if _, err := os.Stat(identityFile); !errors.Is(err, os.ErrNotExist) {
		return errors.New("identity already exists or cannot be checked")
	}
	line, err := bufio.NewReader(io.LimitReader(input, 128)).ReadString('\n')
	token := strings.TrimSpace(line)
	if (err != nil && !errors.Is(err, io.EOF)) || !config.TokenValid(token) {
		return errors.New("provide a valid registration token on stdin")
	}
	identity, err := backend.Register(ctx, token, version)
	if err != nil {
		return err
	}
	if err := config.SaveNew(identityFile, identity); err != nil {
		return errors.New("enrollment consumed but identity save failed; revoke the agent before re-enrolling")
	}
	return nil
}
