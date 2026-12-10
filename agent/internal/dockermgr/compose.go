package dockermgr

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
	"vpshub/agent/internal/files"
)

type composeInput struct {
	Root    string   `json:"root"`
	Files   []string `json:"files"`
	Env     string   `json:"env,omitempty"`
	Service string   `json:"service,omitempty"`
}

var composeKeys = []string{"name", "services", "volumes", "networks", "version"}
var serviceKeys = []string{"image", "build", "command", "entrypoint", "environment", "ports", "volumes", "networks", "depends_on",
	"healthcheck", "restart", "user", "working_dir", "read_only", "init", "mem_limit", "cpus", "pids_limit", "cap_drop", "security_opt", "stop_grace_period"}
var approvedYAMLFile = []string{"compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"}
var serviceName = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$`)
var envKey = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z0-9_]{0,127}$`)

func allowedKeys(o object, keys ...string) bool {
	for key := range o {
		if !slices.Contains(keys, key) {
			return false
		}
	}
	return true
}

func composeShape(doc object) bool {
	if !allowedKeys(doc, composeKeys...) {
		return false
	}
	for name, v := range obj(doc["services"]) {
		service := obj(v)
		if !serviceName.MatchString(name) || service == nil || !allowedKeys(service, serviceKeys...) {
			return false
		}
		if build := obj(service["build"]); build != nil && !allowedKeys(build, "context", "dockerfile") {
			return false
		}
	}
	for name, v := range obj(doc["volumes"]) {
		if !serviceName.MatchString(name) || v != nil && (obj(v) == nil || !allowedKeys(obj(v), "name", "driver")) {
			return false
		}
	}
	for name, v := range obj(doc["networks"]) {
		if !serviceName.MatchString(name) || v != nil && (obj(v) == nil || !allowedKeys(obj(v), "name", "driver", "internal", "ipam") || len(obj(obj(v)["ipam"])) != 0) {
			return false
		}
	}
	return true
}

func approveYAML(node *yaml.Node, depth int, budget *int) bool {
	*budget--
	if depth > 32 || *budget < 0 || node.Anchor != "" || node.Kind == yaml.AliasNode {
		return false
	}
	if !slices.Contains([]string{"", "!!map", "!!seq", "!!str", "!!bool", "!!int", "!!float", "!!null"}, node.Tag) {
		return false
	}
	if node.Kind == yaml.MappingNode {
		seen := map[string]bool{}
		for n := 0; n < len(node.Content); n += 2 {
			key := node.Content[n]
			if key.Tag != "!!str" || seen[key.Value] || key.Value == "<<" {
				return false
			}
			seen[key.Value] = true
		}
	}
	for _, child := range node.Content {
		if !approveYAML(child, depth+1, budget) {
			return false
		}
	}
	return true
}

func validateComposeSource(data []byte) bool {
	decoder := yaml.NewDecoder(bytes.NewReader(data))
	var tree yaml.Node
	budget := 12000
	if decoder.Decode(&tree) != nil || decoder.Decode(new(yaml.Node)) != io.EOF || !approveYAML(&tree, 0, &budget) {
		return false
	}
	var document object
	return tree.Decode(&document) == nil && document != nil && composeShape(document)
}

func sanitizeDotenv(data []byte) ([]byte, error) {
	out := bytes.Buffer{}
	for _, line := range strings.Split(string(data), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		key, value, ok := strings.Cut(line, "=")
		key = strings.TrimSpace(key)
		upper := strings.ToUpper(key)
		if !ok || !envKey.MatchString(key) || strings.HasPrefix(upper, "COMPOSE_") || strings.HasPrefix(upper, "DOCKER_") ||
			strings.HasPrefix(upper, "BUILDKIT_") || strings.HasPrefix(upper, "BUILDX_") || strings.ContainsRune(value, 0) {
			return nil, forbidden
		}
		out.WriteString(key + "=" + value + "\n")
	}
	return out.Bytes(), nil
}

func projectKey(input composeInput) string {
	sum := sha256.Sum256([]byte(input.Root + ":" + input.Files[0]))
	name := strings.ToLower(path.Base(path.Dir(input.Files[0])))
	name = regexp.MustCompile(`[^a-z0-9_-]`).ReplaceAllString(name, "-")
	return fmt.Sprintf("vpshub-%s-%x", name[:min(len(name), 24)], sum[:5])
}

func buildPath(value, directory string) (string, bool) {
	if value == "" {
		value = "."
	}
	if strings.ContainsAny(value, "\x00\\:$") {
		return "", false
	}
	if filepath.IsAbs(value) {
		relative, err := filepath.Rel(directory, value)
		if err != nil {
			return "", false
		}
		value = filepath.ToSlash(relative)
	}
	clean := path.Clean(value)
	return clean, clean != ".." && !strings.HasPrefix(clean, "../") && !path.IsAbs(clean)
}

func escapeInterpolation(value any) any {
	switch current := value.(type) {
	case string:
		return strings.ReplaceAll(current, "$", "$$")
	case []any:
		for i, entry := range current {
			current[i] = escapeInterpolation(entry)
		}
	case object:
		for key, entry := range current {
			current[key] = escapeInterpolation(entry)
		}
	}
	return value
}

func (e *engine) composeSandbox(ctx context.Context, doc object, source *files.DockerInput, project, working, staging string, snapshot bool) ([]string, error) {
	if !composeShape(doc) || len(obj(doc["services"])) == 0 || len(obj(doc["services"])) > 24 {
		return nil, forbidden
	}
	for _, kind := range []string{"volumes", "networks"} {
		for key, value := range obj(doc[kind]) {
			item := obj(value)
			if item == nil {
				item = object{}
				obj(doc[kind])[key] = item
			}
			// Resolved names must remain inside this project.
			if name := str(item["name"]); name != "" && name != project+"_"+key {
				return nil, forbidden
			}
			expected := "local"
			if kind == "networks" {
				expected = "bridge"
			}
			if driver := str(item["driver"]); driver != "" && driver != expected {
				return nil, forbidden
			}
			if kind == "volumes" {
				existing, err := e.inspectRaw(ctx, "volumes", project+"_"+key)
				if err == nil && (existing["Driver"] != "local" || len(obj(existing["Options"])) != 0 ||
					obj(existing["Labels"])["com.docker.compose.project"] != project) {
					return nil, forbidden
				}
				if err != nil && err != notFound {
					return nil, err
				}
			}
		}
	}
	snapshots := map[string]string{}
	services := []string{}
	for name, value := range obj(doc["services"]) {
		service := obj(value)
		services = append(services, name)
		if image := str(service["image"]); image != "" && !imageName.MatchString(image) {
			return nil, forbidden
		}
		for _, value := range rows(service["volumes"]) {
			volume := obj(value)
			if !allowedKeys(volume, "type", "source", "target", "read_only", "volume") ||
				volume["type"] != "volume" || obj(doc["volumes"])[str(volume["source"])] == nil ||
				!allowedVolumeTarget(str(volume["target"])) || !allowedKeys(obj(volume["volume"]), "nocopy") {
				return nil, forbidden
			}
			volume["volume"] = object{"nocopy": true}
		}
		for _, value := range rows(service["ports"]) {
			port := obj(value)
			if port == nil || !allowedKeys(port, "name", "mode", "target", "published", "protocol", "host_ip", "app_protocol") || str(port["host_ip"]) != "" && port["host_ip"] != "127.0.0.1" {
				return nil, forbidden
			}
			port["host_ip"] = "127.0.0.1"
		}
		if opts := rows(service["security_opt"]); len(opts) > 0 && (len(opts) != 1 || opts[0] != "no-new-privileges:true") {
			return nil, forbidden
		}
		service["security_opt"] = []any{"no-new-privileges:true"}
		service["cap_drop"] = []any{"ALL"}
		service["cap_add"] = []any{"CHOWN", "DAC_OVERRIDE", "FOWNER", "SETGID", "SETUID", "KILL", "NET_BIND_SERVICE"}
		if build := obj(service["build"]); build != nil {
			contextPath, ok := buildPath(str(build["context"]), staging)
			if !ok {
				return nil, forbidden
			}
			dockerfile, ok := buildPath(str(build["dockerfile"]), "/nonexistent")
			if str(build["dockerfile"]) == "" {
				dockerfile, ok = "Dockerfile", true
			}
			if !ok || path.IsAbs(str(build["dockerfile"])) || dockerfile == "." {
				return nil, forbidden
			}
			input := path.Join(working, contextPath)
			if input == "." {
				input = ""
			}
			body, err := dockerfileSource(source, path.Join(input, dockerfile))
			if err != nil {
				return nil, err
			}
			if snapshot {
				dest := snapshots[contextPath]
				if dest == "" {
					if len(snapshots) >= 4 {
						return nil, tooLarge
					}
					dest = filepath.Join(staging, fmt.Sprintf("build-%d", len(snapshots)))
					if err := source.Snapshot(ctx, strings.TrimPrefix(input, "./"), dest); err != nil {
						return nil, err
					}
					snapshots[contextPath] = dest
				}
				if err := os.WriteFile(filepath.Join(dest, dockerfile), body, 0600); err != nil {
					return nil, err
				}
				build["context"] = dest
			}
		}
	}
	slices.Sort(services)
	return services, nil
}

func composeWithSource(op string) bool {
	return slices.Contains([]string{"compose-validate", "compose-status", "compose-pull", "compose-build", "compose-up",
		"compose-recreate", "compose-redeploy", "compose-start", "compose-stop", "compose-restart", "compose-down"}, op)
}

func (e *engine) compose(ctx context.Context, r request, admin bool, statePath string) (any, error) {
	var input composeInput
	if !decode(r.Config, &input) || len(input.Files) < 1 || len(input.Files) > 4 ||
		!slices.Contains(approvedYAMLFile, path.Base(input.Files[0])) ||
		input.Service != "" && !serviceName.MatchString(input.Service) {
		return nil, invalid
	}
	source, err := files.OpenDockerInput(input.Root, statePath, admin)
	if err != nil {
		return nil, forbidden
	}
	defer source.Close()
	staging, err := os.MkdirTemp("", "vpshub-compose-")
	if err != nil {
		return nil, unavailable
	}
	defer os.RemoveAll(staging)
	project, working := projectKey(input), path.Dir(input.Files[0])
	options := []string{"compose", "--ansi", "never", "--progress", "json", "--project-name", project, "--project-directory", staging, "--parallel", "2"}
	envFile := "/dev/null"
	if input.Env != "" {
		if path.Dir(input.Env) != working || (path.Base(input.Env) != ".env" && !strings.HasPrefix(path.Base(input.Env), ".env.")) {
			return nil, forbidden
		}
		data, err := source.Read(input.Env, 64<<10)
		if err != nil {
			return nil, forbidden
		}
		data, err = sanitizeDotenv(data)
		if err != nil {
			return nil, err
		}
		envFile = filepath.Join(staging, "interpolation.env")
		if err := os.WriteFile(envFile, data, 0600); err != nil {
			return nil, unavailable
		}
	}
	args := append(slices.Clone(options), "--env-file", envFile)
	for i, rel := range input.Files {
		if path.Dir(rel) != working || !slices.Contains([]string{".yaml", ".yml"}, path.Ext(rel)) {
			return nil, forbidden
		}
		raw, err := source.Read(rel, 256<<10)
		if err != nil || !validateComposeSource(raw) {
			return nil, invalid
		}
		name := filepath.Join(staging, fmt.Sprintf("input-%d.yaml", i))
		if err := os.WriteFile(name, raw, 0600); err != nil {
			return nil, unavailable
		}
		args = append(args, "-f", name)
	}
	resolve := trustedCommand(ctx, "/usr/bin/docker", append(args, "config", "--format", "json", "--no-env-resolution")...)
	resolve.Dir = staging
	var resolved limitedOutput
	resolve.Stdout = &resolved
	if err := resolve.Run(); err != nil || resolved.overflow {
		return nil, invalid
	}
	var document object
	if json.Unmarshal(resolved.Bytes(), &document) != nil {
		return nil, invalid
	}
	operation := strings.TrimPrefix(r.Operation, "compose-")
	snapshot := operation == "build" || operation == "redeploy"
	services, err := e.composeSandbox(ctx, document, source, project, working, staging, snapshot)
	if err != nil {
		return nil, err
	}
	if input.Service != "" && !slices.Contains(services, input.Service) {
		return nil, notFound
	}
	if operation == "validate" || operation == "status" {
		return e.composeStatus(ctx, project, services)
	}
	encoded, err := json.Marshal(escapeInterpolation(document))
	if err != nil {
		return nil, invalid
	}
	cmdArgs := append(options, "--env-file", "/dev/null", "-f", "-")
	run := func(args ...string) error {
		if input.Service != "" {
			if args[0] == "up" {
				args = append(args, "--no-deps")
			}
			args = append(args, "--", input.Service)
		}
		cmd := trustedCommand(ctx, "/usr/bin/docker", append(slices.Clone(cmdArgs), args...)...)
		cmd.Dir = staging
		cmd.Env = append(cmd.Env, "BUILDKIT_PROGRESS=rawjson", "DOCKER_CONFIG="+filepath.Join(staging, "docker-config"))
		cmd.Stdin = bytes.NewReader(encoded)
		emit(ctx, args[0], "running")
		err := runComposeCommand(ctx, cmd)
		if err != nil {
			emit(ctx, args[0], "failed")
		} else {
			emit(ctx, args[0], "done")
		}
		return err
	}
	switch operation {
	case "deploy", "up":
		err = run("up", "-d", "--no-build")
	case "recreate":
		err = run("up", "-d", "--no-build", "--force-recreate")
	case "redeploy":
		if err = run("build"); err == nil {
			err = run("up", "-d", "--no-build", "--force-recreate")
		}
	case "pull":
		err = run("pull", "--ignore-buildable")
	case "build", "start", "stop", "restart":
		err = run(operation)
	case "down":
		if input.Service == "" {
			err = run("down")
		} else if err = run("stop"); err == nil {
			err = run("rm", "-f")
		}
	default:
		return nil, invalid
	}
	if err != nil {
		return nil, err
	}
	return e.composeStatus(ctx, project, services)
}

type limitedOutput struct {
	bytes.Buffer
	overflow bool
}

func (w *limitedOutput) Write(data []byte) (int, error) {
	if w.Len()+len(data) > 1024*1024 {
		w.overflow = true
		return 0, tooLarge
	}
	return w.Buffer.Write(data)
}

func (e *engine) composeStatus(ctx context.Context, project string, services []string) (object, error) {
	containers, err := e.resources(ctx, "containers")
	if err != nil {
		return nil, err
	}
	items := []object{}
	state := "not-deployed"
	for _, container := range containers {
		labels := obj(container["Labels"])
		if labels["com.docker.compose.project"] != project {
			continue
		}
		if container["State"] == "running" {
			state = "running"
		} else if state != "running" {
			state = "stopped"
		}
		items = append(items, object{"id": container["Id"], "name": labels["com.docker.compose.service"], "State": container["State"], "Ports": container["Ports"]})
	}
	return object{"project": project, "projectState": state, "serviceNames": services, "items": items}, nil
}

func runComposeCommand(ctx context.Context, cmd *exec.Cmd) error {
	writer := &composeProgressWriter{ctx: ctx}
	cmd.Stdout = writer
	cmd.Stderr = writer
	cmd.WaitDelay = 2 * time.Second
	if err := cmd.Run(); err != nil {
		if writer.failure != "" {
			return writer.failure
		}
		return fault("DOCKER_COMPOSE_FAILED")
	}
	return nil
}
