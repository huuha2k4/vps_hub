package config

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"syscall"
)

var tokenPattern = regexp.MustCompile("^[A-Za-z0-9_-]{64}$")

type Identity struct {
	AgentID             string `json:"agentId"`
	ServerID            string `json:"serverId"`
	Credential          string `json:"credential"`
	PollIntervalSeconds int    `json:"pollIntervalSeconds"`
}

func TokenValid(token string) bool {
	return tokenPattern.MatchString(token)
}

// Root service state belongs to the installer. Never treat a leftover
// non-root-owned credential, symlink or hard link as root service state.
func ValidateAdministratorState(identity string) error {
	if identity != "/var/lib/vpshub-agent/identity.json" {
		return errors.New("administrator mode requires the installer-managed identity path")
	}
	dir := filepath.Dir(identity)
	for _, name := range []string{"/var", "/var/lib", dir} {
		info, err := os.Lstat(name)
		if err != nil || !info.IsDir() || info.Sys().(*syscall.Stat_t).Uid != 0 || info.Mode().Perm()&0022 != 0 ||
			(name == dir && info.Mode().Perm()&0077 != 0) {
			return errors.New("administrator state directory is not protected")
		}
	}
	for _, name := range []string{identity, filepath.Join(dir, "mqtt.json")} {
		info, err := os.Lstat(name)
		if name != identity && errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 {
			return errors.New("administrator credential files are not protected")
		}
		stat := info.Sys().(*syscall.Stat_t)
		if stat.Uid != 0 || stat.Nlink != 1 {
			return errors.New("administrator credential ownership is invalid")
		}
	}
	return nil
}

func Load(path string) (Identity, error) {
	var identity Identity
	file, err := os.Open(path)
	if err != nil {
		return identity, errors.New("cannot open agent identity")
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 || info.Size() > 4096 {
		return identity, errors.New("agent identity must be a protected regular file")
	}
	if json.NewDecoder(file).Decode(&identity) != nil || !identity.Valid() {
		return Identity{}, errors.New("invalid agent identity")
	}
	return identity, nil
}

func (i Identity) Valid() bool {
	return i.AgentID != "" && i.ServerID != "" && TokenValid(i.Credential) &&
		i.PollIntervalSeconds >= 5 && i.PollIntervalSeconds <= 600
}

// SaveNew links a private, completed file atomically without overwriting an existing identity.
func SaveNew(path string, identity Identity) error {
	if !identity.Valid() {
		return errors.New("invalid agent identity")
	}
	file, err := os.CreateTemp(filepath.Dir(path), ".identity-*")
	if err != nil {
		return errors.New("cannot create protected identity file")
	}
	defer os.Remove(file.Name())
	defer file.Close()
	if json.NewEncoder(file).Encode(identity) != nil || file.Sync() != nil || file.Close() != nil {
		return errors.New("cannot save agent identity")
	}
	if os.Link(file.Name(), path) != nil {
		return errors.New("cannot publish agent identity or identity already exists")
	}
	return nil
}
