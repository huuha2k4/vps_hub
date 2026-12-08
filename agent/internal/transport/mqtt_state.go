package transport

import (
	"encoding/json"
	"os"
	"path/filepath"

	"vpshub/agent/internal/client"
)

func LoadMQTT(path, agentID string) client.MQTTConfig {
	if path == "" {
		return client.MQTTConfig{}
	}
	file, err := os.Open(path)
	if err != nil {
		return client.MQTTConfig{}
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 || info.Size() > 4096 {
		return client.MQTTConfig{}
	}
	var config client.MQTTConfig
	if json.NewDecoder(file).Decode(&config) != nil || !validMQTT(config, agentID) {
		return client.MQTTConfig{}
	}
	return config
}

func SaveMQTT(path string, config client.MQTTConfig) error {
	if path == "" {
		return nil
	}
	file, err := os.CreateTemp(filepath.Dir(path), ".mqtt-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	defer file.Close()
	if err = json.NewEncoder(file).Encode(config); err != nil {
		return err
	}
	if err = file.Sync(); err != nil {
		return err
	}
	if err = file.Close(); err != nil {
		return err
	}
	return os.Rename(file.Name(), path)
}
