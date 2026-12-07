package config

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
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
