package dockermgr

import (
	"context"
	"os"
	"path"
	"path/filepath"
	"strings"

	"vpshub/agent/internal/files"
)

type imageBuildInput struct {
	Root       string `json:"root"`
	Context    string `json:"context"`
	Dockerfile string `json:"dockerfile,omitempty"`
}

func dockerfileSource(source *files.DockerInput, file string) ([]byte, error) {
	body, err := source.Read(file, 256<<10)
	if err != nil {
		return nil, invalid
	}
	for _, line := range strings.Split(string(body), "\n") {
		line = strings.ToLower(strings.TrimSpace(strings.TrimPrefix(line, "\ufeff")))
		if strings.HasPrefix(line, "#") && strings.HasPrefix(strings.TrimSpace(strings.TrimPrefix(line, "#")), "syntax") {
			return nil, forbidden
		}
	}
	return body, nil
}

func (e *engine) buildImage(ctx context.Context, r request) (any, error) {
	var input imageBuildInput
	if r.Image == "" || strings.Contains(r.Image, "@") || !decode(r.Config, &input) {
		return nil, invalid
	}
	file, ok := buildPath(input.Dockerfile, "/nonexistent")
	if input.Dockerfile == "" {
		file, ok = "Dockerfile", true
	}
	if !ok || path.IsAbs(input.Dockerfile) || file == "." {
		return nil, forbidden
	}
	source, err := files.OpenDockerInput(input.Root, e.statePath, e.administrator)
	if err != nil {
		return nil, forbidden
	}
	defer source.Close()
	body, err := dockerfileSource(source, path.Join(input.Context, file))
	if err != nil {
		return nil, err
	}
	staging, err := os.MkdirTemp("", "vpshub-build-")
	if err != nil {
		return nil, unavailable
	}
	defer os.RemoveAll(staging)
	dir := filepath.Join(staging, "context")
	if err := source.Snapshot(ctx, input.Context, dir); err != nil {
		return nil, err
	}
	dockerfile := filepath.Join(dir, file)
	if err := os.WriteFile(dockerfile, body, 0600); err != nil {
		return nil, unavailable
	}
	cmd := trustedCommand(ctx, "/usr/bin/docker", "build", "--progress", "rawjson", "--file", dockerfile, "--tag", r.Image, dir)
	cmd.Dir = staging
	cmd.Env = append(cmd.Env, "DOCKER_CONFIG="+filepath.Join(staging, "docker-config"))
	emit(ctx, "build", "running")
	if err := runComposeCommand(ctx, cmd); err != nil {
		emit(ctx, "build", "failed")
		if err == notFound || err == conflict {
			return nil, err
		}
		return nil, fault("DOCKER_BUILD_FAILED")
	}
	emit(ctx, "build", "done")
	return object{"ok": true}, nil
}
