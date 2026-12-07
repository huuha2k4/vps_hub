package collector

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

type software struct {
	Name      string  `json:"name"`
	Available bool    `json:"available"`
	Version   *string `json:"version"`
}

// Limit captured output while draining the child stream.
type cappedOutput struct{ bytes.Buffer }

func (out *cappedOutput) Write(data []byte) (int, error) {
	if left := 4096 - out.Len(); left > 0 {
		out.Buffer.Write(data[:min(left, len(data))])
	}
	return len(data), nil
}

func pm2Version(executable string) string {
	path, err := filepath.EvalSymlinks(executable)
	if err != nil {
		return ""
	}
	file, err := os.Open(filepath.Join(filepath.Dir(path), "..", "package.json"))
	if err != nil {
		return ""
	}
	defer file.Close()
	var pkg struct {
		Name    string
		Version string
	}
	if json.NewDecoder(io.LimitReader(file, 64*1024)).Decode(&pkg) != nil || pkg.Name != "pm2" {
		return ""
	}
	return pkg.Version
}

func Software(ctx context.Context) (any, error) {
	probes := []struct {
		name, executable string
		args             []string
	}{
		{"nginx", "nginx", []string{"-v"}}, {"docker", "docker", []string{"--version"}},
		{"docker-compose", "docker", []string{"compose", "version", "--short"}}, {"pm2", "pm2", nil},
		{"node", "node", []string{"--version"}}, {"git", "git", []string{"--version"}},
		{"python", "python3", []string{"--version"}}, {"java", "java", []string{"-version"}},
		{"systemd", "systemctl", []string{"--version"}},
	}
	found := make([]software, 0, len(probes))
	for _, probe := range probes {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		path, err := exec.LookPath(probe.executable)
		value := software{Name: probe.name, Available: err == nil}
		if err == nil {
			version := ""
			if probe.name == "pm2" {
				version = pm2Version(path)
			} else {
				deadline, cancel := context.WithTimeout(ctx, 2*time.Second)
				command := exec.CommandContext(deadline, path, probe.args...)
				command.WaitDelay = 500 * time.Millisecond
				var output cappedOutput
				command.Stdout = &output
				command.Stderr = &output
				if command.Run() == nil {
					version = output.String()
				} else if probe.name == "docker-compose" {
					value.Available = false
				}
				cancel()
			}
			line, _, _ := strings.Cut(version, "\n")
			if line = clean(line, 160); line != "" {
				value.Version = &line
			}
		}
		found = append(found, value)
	}
	return map[string]any{"software": found}, nil
}
