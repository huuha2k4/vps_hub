package dockermgr

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"
)

const get = http.MethodGet
const post = http.MethodPost
const remove = http.MethodDelete

var resourceName = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$`)
var imageName = regexp.MustCompile(`^[a-z0-9][a-zA-Z0-9_./:@-]{0,254}$`)
var fullID = regexp.MustCompile(`^[a-f0-9]{64}$`)
var reads = []string{"overview", "list", "inspect", "logs", "stats", "disk", "cleanup-preview", "daemon-logs"}
var writes = []string{"create", "start", "stop", "restart", "pause", "unpause", "kill", "rename", "update", "remove", "pull", "build-image", "tag", "connect", "disconnect", "down", "cleanup", "prune-build-cache", "daemon-start", "daemon-stop", "daemon-restart"}
var kinds = []string{"containers", "images", "volumes", "networks", "compose"}

func validRequest(r request, action string) bool {
	if len(r.Search) > 128 || r.Page < 0 || r.Page > 10000 || r.Limit < 0 || r.Limit > 100 || len(r.IDs) > 20 ||
		r.Kind != "" && !slices.Contains(kinds, r.Kind) || r.Sort != "" && r.Sort != "asc" && r.Sort != "desc" ||
		r.State != "" && !slices.Contains([]string{"running", "exited", "paused", "created", "dead", "restarting", "removing", "dangling"}, r.State) ||
		r.Tail != 0 && r.Tail != 100 && r.Tail != 500 && r.Tail != 1000 ||
		r.ID != "" && !resourceName.MatchString(r.ID) && !(strings.HasPrefix(r.ID, "sha256:") && fullID.MatchString(strings.TrimPrefix(r.ID, "sha256:"))) ||
		r.Name != "" && !resourceName.MatchString(r.Name) || r.Network != "" && !resourceName.MatchString(r.Network) ||
		r.Image != "" && !imageName.MatchString(r.Image) {
		return false
	}
	for _, id := range r.IDs {
		if !resourceName.MatchString(id) && !(strings.HasPrefix(id, "sha256:") && fullID.MatchString(strings.TrimPrefix(id, "sha256:"))) {
			return false
		}
	}
	if r.Since != "" {
		if _, err := time.Parse(time.RFC3339Nano, r.Since); err != nil {
			return false
		}
	}
	if composeWithSource(r.Operation) {
		if r.Kind != "compose" || len(r.Config) == 0 {
			return false
		}
		if r.Operation == "compose-validate" || r.Operation == "compose-status" {
			return action == "DOCKER_READ"
		}
		return action == "DOCKER_WRITE" && r.Confirm
	}
	if action == "DOCKER_READ" {
		return slices.Contains(reads, r.Operation)
	}
	if action != "DOCKER_WRITE" || !slices.Contains(writes, r.Operation) {
		return false
	}
	return !slices.Contains([]string{"stop", "restart", "pause", "kill", "remove", "disconnect", "down", "build-image", "cleanup", "prune-build-cache", "daemon-stop", "daemon-restart"}, r.Operation) || r.Confirm
}

func overview(ctx context.Context, e *engine, version object, err error) (any, error) {
	out := object{"socket": socketPath}
	if _, err := os.Stat("/run/systemd/system"); err == nil {
		systemd, cancel := context.WithTimeout(ctx, 2*time.Second)
		if value, _ := trustedCommand(systemd, "/usr/bin/systemctl", "is-active", "docker.service").Output(); len(value) <= 64 {
			state := strings.TrimSpace(string(value))
			if state != "" {
				out["systemdStatus"] = state
			}
		}
		cancel()
	}
	if err != nil {
		out["status"] = "stopped"
		if errors.Is(err, forbidden) {
			out["status"] = "permission-denied"
		} else if errors.Is(err, fault("DOCKER_INCOMPATIBLE")) {
			out["status"] = "incompatible"
		} else if _, statErr := os.Stat("/usr/bin/docker"); os.IsNotExist(statErr) {
			if _, socketErr := os.Stat(socketPath); os.IsNotExist(socketErr) {
				out["status"] = "not-installed"
			}
		}
		return out, nil
	}
	out["status"] = "running"
	out["engine"] = copyFields(version, "Version", "ApiVersion", "MinAPIVersion")
	var info object
	if err = e.json(ctx, get, "/info", nil, nil, &info); err != nil {
		return nil, err
	}
	out["info"] = copyFields(info, "Containers", "ContainersRunning", "ContainersPaused", "ContainersStopped", "Images", "Driver", "CgroupVersion", "DockerRootDir")
	for _, kind := range []string{"volumes", "networks"} {
		if items, err := e.resources(ctx, kind); err == nil {
			out[kind] = len(items)
		}
	}
	if version, err := trustedCommand(ctx, "/usr/bin/docker", "compose", "version", "--short").Output(); err == nil && len(version) <= 128 {
		out["composeVersion"] = strings.TrimSpace(string(version))
	}
	return out, nil
}

func (e *engine) resources(ctx context.Context, kind string) ([]object, error) {
	var list []object
	switch kind {
	case "containers", "compose":
		if err := e.json(ctx, get, "/containers/json", query("all", "true"), nil, &list); err != nil {
			return nil, err
		}
	case "images":
		if err := e.json(ctx, get, "/images/json", query("all", "true"), nil, &list); err != nil {
			return nil, err
		}
	case "volumes":
		var response struct{ Volumes []object }
		if err := e.json(ctx, get, "/volumes", nil, nil, &response); err != nil {
			return nil, err
		}
		list = response.Volumes
	case "networks":
		if err := e.json(ctx, get, "/networks", nil, nil, &list); err != nil {
			return nil, err
		}
	default:
		return nil, invalid
	}
	return list, nil
}

func firstString(value any) string {
	for _, item := range rows(value) {
		if s := str(item); s != "" {
			return s
		}
	}
	return ""
}
func volumeReferences(containers []object) map[string][]string {
	refs := map[string][]string{}
	for _, container := range containers {
		for _, mount := range rows(container["Mounts"]) {
			value := obj(mount)
			if value["Type"] == "volume" && str(value["Name"]) != "" {
				name := str(value["Name"])
				refs[name] = append(refs[name], strings.TrimPrefix(firstString(container["Names"]), "/"))
			}
		}
	}
	return refs
}

func (e *engine) list(ctx context.Context, r request) (any, error) {
	items, err := e.resources(ctx, r.Kind)
	if err != nil {
		return nil, err
	}
	var volumes map[string][]string
	imageRefs := map[string]int{}
	if r.Kind == "volumes" || r.Kind == "images" {
		containers, err := e.resources(ctx, "containers")
		if err != nil {
			return nil, err
		}
		volumes = volumeReferences(containers)
		for _, container := range containers {
			imageRefs[str(container["ImageID"])]++
		}
	}
	visible := make([]object, 0, len(items))
	projects := map[string]object{}
	for _, item := range items {
		var row object
		switch r.Kind {
		case "containers":
			row = copyFields(item, "Image", "State", "Status", "Created", "Ports")
			row["name"] = strings.TrimPrefix(firstString(item["Names"]), "/")
		case "images":
			row = copyFields(item, "RepoTags", "Created", "Size")
			row["name"] = firstString(item["RepoTags"])
			row["containers"] = imageRefs[str(item["Id"])]
			if r.State == "dangling" && str(row["name"]) != "" && row["name"] != "<none>:<none>" {
				continue
			}
		case "volumes":
			row = copyFields(item, "Driver", "Mountpoint", "CreatedAt", "Scope")
			row["name"], row["id"], row["containers"] = item["Name"], item["Name"], volumes[str(item["Name"])]
		case "networks":
			row = copyFields(item, "Driver", "Scope", "Created", "Internal")
			row["name"] = item["Name"]
		case "compose":
			labels := obj(item["Labels"])
			name := str(labels["com.docker.compose.project"])
			if !resourceName.MatchString(name) {
				continue
			}
			project := projects[name]
			if project == nil {
				project = object{"id": name, "name": name, "workingDirectory": str(labels["com.docker.compose.project.working_dir"]), "files": str(labels["com.docker.compose.project.config_files"]), "services": []object{}}
				projects[name] = project
				visible = append(visible, project)
			}
			services, _ := project["services"].([]object)
			if len(services) < 50 {
				project["services"] = append(services, object{"id": item["Id"], "name": labels["com.docker.compose.service"], "state": item["State"]})
			}
			continue
		}
		if row["id"] == nil {
			row["id"] = item["Id"]
		}
		if str(row["name"]) == "" {
			row["name"] = row["id"]
		}
		if r.Kind == "containers" && r.State != "" && r.State != str(row["State"]) {
			continue
		}
		visible = append(visible, row)
	}
	needle := strings.ToLower(r.Search)
	visible = slices.DeleteFunc(visible, func(row object) bool {
		return !strings.Contains(strings.ToLower(str(row["name"])+" "+str(row["id"])+" "+str(row["Image"])), needle)
	})
	sort.Slice(visible, func(i, j int) bool {
		a, b := strings.ToLower(str(visible[i]["name"])), strings.ToLower(str(visible[j]["name"]))
		if a == b {
			a, b = str(visible[i]["id"]), str(visible[j]["id"])
		}
		if r.Sort == "desc" {
			return a > b
		}
		return a < b
	})
	page, limit := max(1, r.Page), r.Limit
	if limit == 0 {
		limit = 25
	}
	start := min((page-1)*limit, len(visible))
	return object{"items": visible[start:min(start+limit, len(visible))], "total": len(visible), "page": page, "limit": limit}, nil
}

func resourcePath(kind, id string) string {
	return "/" + kind + "/" + url.PathEscape(id)
}

func (e *engine) inspectRaw(ctx context.Context, kind, id string) (object, error) {
	if id == "" || kind == "compose" {
		return nil, invalid
	}
	path := resourcePath(kind, id)
	if kind == "containers" || kind == "images" {
		path += "/json"
	}
	var raw object
	err := e.json(ctx, get, path, nil, nil, &raw)
	return raw, err
}

func (e *engine) inspect(ctx context.Context, r request) (any, error) {
	raw, err := e.inspectRaw(ctx, r.Kind, r.ID)
	if err != nil {
		return nil, err
	}
	switch r.Kind {
	case "containers":
		out := copyFields(raw, "Id", "Name", "Image", "Created", "Platform")
		state := obj(raw["State"])
		out["State"] = copyFields(state, "Status", "Running", "Paused", "Restarting", "OOMKilled", "ExitCode", "StartedAt", "FinishedAt")
		if health := obj(state["Health"]); health != nil {
			out["Health"] = copyFields(health, "Status", "FailingStreak")
		}
		out["Config"] = copyFields(obj(raw["Config"]), "Image", "User", "WorkingDir", "Tty")
		out["Limits"] = copyFields(obj(raw["HostConfig"]), "Memory", "NanoCpus", "RestartPolicy")
		network := obj(raw["NetworkSettings"])
		out["Ports"] = network["Ports"]
		projected := object{}
		for name, endpoint := range obj(network["Networks"]) {
			projected[name] = copyFields(obj(endpoint), "IPAddress", "Gateway", "MacAddress")
		}
		out["Networks"] = projected
		mounts := []object{}
		for _, mount := range rows(raw["Mounts"]) {
			mounts = append(mounts, copyFields(obj(mount), "Type", "Name", "Destination", "Mode", "RW"))
		}
		out["Mounts"] = mounts
		return out, nil
	case "images":
		return copyFields(raw, "Id", "RepoTags", "RepoDigests", "Created", "Size", "Architecture", "Os"), nil
	case "volumes":
		out := copyFields(raw, "Name", "Driver", "Mountpoint", "CreatedAt", "Scope")
		containers, err := e.resources(ctx, "containers")
		if err != nil {
			return nil, err
		}
		out["containers"] = volumeReferences(containers)[r.ID]
		return out, nil
	case "networks":
		out := copyFields(raw, "Id", "Name", "Driver", "Scope", "Internal", "IPAM")
		containers := object{}
		for id, container := range obj(raw["Containers"]) {
			containers[id] = copyFields(obj(container), "Name", "IPv4Address", "IPv6Address")
		}
		out["Containers"] = containers
		return out, nil
	}
	return nil, invalid
}

func (e *engine) stats(ctx context.Context, r request) (any, error) {
	if r.Kind != "containers" || r.ID == "" {
		return nil, invalid
	}
	var raw object
	err := e.json(ctx, get, resourcePath("containers", r.ID)+"/stats", query("stream", "false"), nil, &raw)
	if err != nil {
		return nil, err
	}
	number := func(v any) float64 { n, _ := v.(float64); return n }
	cpu, old := obj(raw["cpu_stats"]), obj(raw["precpu_stats"])
	used := number(obj(cpu["cpu_usage"])["total_usage"]) - number(obj(old["cpu_usage"])["total_usage"])
	system := number(cpu["system_cpu_usage"]) - number(old["system_cpu_usage"])
	var percent float64
	if system > 0 && used >= 0 {
		percent = 100 * used / system * max(1, number(cpu["online_cpus"]))
	}
	memory := obj(raw["memory_stats"])
	return object{"cpuPercent": percent, "memoryBytes": number(memory["usage"]), "memoryLimit": number(memory["limit"])}, nil
}

var secretLine = regexp.MustCompile(`(?i)(password|passwd|token|secret|authorization|cookie|api[_-]?key|private key|credential|://[^ /]+@)`)

func (e *engine) logs(ctx context.Context, r request) (any, error) {
	if r.Kind != "containers" || r.ID == "" {
		return nil, invalid
	}
	raw, err := e.inspectRaw(ctx, "containers", r.ID)
	if err != nil {
		return nil, err
	}
	config := obj(raw["Config"])
	tail := r.Tail
	if tail == 0 {
		tail = 100
	}
	q := query("stdout", "true", "stderr", "true", "timestamps", "true", "tail", strconv.Itoa(tail))
	if r.Since != "" {
		t, _ := time.Parse(time.RFC3339Nano, r.Since)
		t = t.Add(time.Nanosecond)
		q.Set("since", strconv.FormatInt(t.Unix(), 10)+"."+strconv.FormatInt(int64(t.Nanosecond())+1000000000, 10)[1:])
	}
	resp, err := e.response(ctx, get, resourcePath("containers", r.ID)+"/logs", q, nil)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	const maxLogs = 256 * 1024
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxLogs+1))
	if err != nil {
		return nil, err
	}
	truncated := len(data) > maxLogs
	data = data[:min(len(data), maxLogs)]
	var content strings.Builder
	if !boolValue(config["Tty"]) {
		for len(data) >= 8 {
			size := int(binary.BigEndian.Uint32(data[4:8]))
			if size > len(data)-8 {
				truncated = true
				break
			}
			content.Write(data[8 : 8+size])
			data = data[8+size:]
		}
	} else {
		if truncated {
			if end := strings.LastIndexByte(string(data), '\n'); end >= 0 {
				data = data[:end+1]
			} else {
				data = nil
			}
		}
		content.Write(data)
	}
	lines := strings.Split(content.String(), "\n")
	cursor := r.Since
	insidePEM := false
	out := make([]string, 0, min(len(lines), tail))
	for _, line := range lines {
		stamp, message, ok := strings.Cut(line, " ")
		if !ok {
			continue
		}
		if _, err := time.Parse(time.RFC3339Nano, stamp); err != nil {
			continue
		}
		cursor = stamp
		insidePEM = insidePEM || strings.Contains(message, "-----BEGIN ")
		if insidePEM || secretLine.MatchString(message) {
			insidePEM = insidePEM && !strings.Contains(message, "-----END ")
			message = "[đã che]"
		} else {
			for _, entry := range rows(config["Env"]) {
				name, value, _ := strings.Cut(str(entry), "=")
				if secretLine.MatchString(name) && value != "" {
					message = strings.ReplaceAll(message, value, "[đã che]")
				}
			}
		}
		out = append(out, stamp+" "+message)
		if len(out) >= tail {
			break
		}
	}
	return object{"lines": out, "cursor": cursor, "truncated": truncated}, nil
}

func (e *engine) run(ctx context.Context, r request, administrator bool) (any, error) {
	switch r.Operation {
	case "list":
		return e.list(ctx, r)
	case "inspect":
		return e.inspect(ctx, r)
	case "logs":
		return e.logs(ctx, r)
	case "stats":
		return e.stats(ctx, r)
	case "disk", "cleanup-preview", "cleanup", "prune-build-cache":
		return e.disk(ctx, r)
	default:
		return e.mutate(ctx, r, administrator)
	}
}

func jsonText(value any) string { raw, _ := json.Marshal(value); return string(raw) }
