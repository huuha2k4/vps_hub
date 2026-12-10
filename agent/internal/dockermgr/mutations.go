package dockermgr

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"os"
	"path"
	"slices"
	"strconv"
	"strings"
	"time"

	"vpshub/agent/internal/files"
)

type port struct {
	Host      int
	Container int
	Protocol  string
}
type mount struct {
	Volume   string
	Target   string
	ReadOnly bool
}
type bindMount struct {
	Root     string `json:"root"`
	Path     string `json:"path"`
	Target   string `json:"target"`
	ReadOnly bool   `json:"readOnly"`
}

const bindLabel = "io.vpshub.bind-spec"

type containerConfig struct {
	Command       []string
	Entrypoint    []string
	Env           map[string]string
	Ports         []port
	Volumes       []mount
	Binds         []bindMount
	RestartPolicy string
	MemoryBytes   int64
	NanoCpus      int64
	WorkingDir    string
	User          string
	Labels        map[string]string
}

func allowedTarget(target string) bool {
	if !strings.HasPrefix(target, "/") || target == "/" || path.Clean(target) != target {
		return false
	}
	for _, directory := range []string{"/run", "/var/run", "/var/lib", "/proc", "/sys", "/dev", "/etc", "/root", "/usr", "/var/log", "/boot"} {
		if target == directory || strings.HasPrefix(target, directory+"/") {
			return false
		}
	}
	return true
}

func allowedVolumeTarget(target string) bool {
	return allowedTarget(target) || slices.Contains([]string{"/var/lib/postgresql/data", "/var/lib/mysql", "/var/lib/mongodb"}, target)
}

func limits(policy string, memory, cpu int64) (object, error) {
	if memory < 0 || memory > 1<<40 || memory > 0 && memory < 6<<20 || cpu < 0 || cpu > 256e9 {
		return nil, invalid
	}
	out := object{"Memory": memory, "NanoCpus": cpu}
	if policy != "" {
		if !slices.Contains([]string{"no", "on-failure", "always", "unless-stopped"}, policy) {
			return nil, invalid
		}
		out["RestartPolicy"] = object{"Name": policy}
	}
	return out, nil
}

func (e *engine) createContainer(ctx context.Context, r request) (any, error) {
	var config containerConfig
	if r.Name == "" || r.Image == "" || !decode(r.Config, &config) || len(config.Ports) > 20 || len(config.Volumes)+len(config.Binds) > 20 || len(config.Env) > 64 || len(config.Labels) > 32 || len(config.Command) > 64 || len(config.Entrypoint) > 32 {
		return nil, invalid
	}
	host, err := limits(config.RestartPolicy, config.MemoryBytes, config.NanoCpus)
	if err != nil {
		return nil, err
	}
	image, err := e.inspectRaw(ctx, "images", r.Image)
	if err != nil {
		return nil, err
	}
	imageConfig := obj(image["Config"])
	for key := range obj(imageConfig["Labels"]) {
		if strings.HasPrefix(strings.ToLower(key), "com.docker.compose.") || strings.HasPrefix(strings.ToLower(key), "io.vpshub.") {
			return nil, forbidden
		}
	}
	for target := range obj(imageConfig["Volumes"]) {
		if !allowedVolumeTarget(target) {
			return nil, forbidden
		}
	}
	if r.Network != "" && r.Network != "none" {
		network, err := e.inspectRaw(ctx, "networks", r.Network)
		if err != nil {
			return nil, err
		}
		if network["Driver"] != "bridge" {
			return nil, forbidden
		}
		host["NetworkMode"] = r.Network
	} else if r.Network == "none" {
		host["NetworkMode"] = "none"
	}
	host["SecurityOpt"] = []string{"no-new-privileges:true"}
	host["CapDrop"] = []string{"ALL"}
	host["PidsLimit"] = 512
	ports, bindings := object{}, object{}
	hostPorts := map[string]bool{}
	for _, mapping := range config.Ports {
		if mapping.Protocol == "" {
			mapping.Protocol = "tcp"
		}
		if mapping.Host < 1 || mapping.Host > 65535 || mapping.Container < 1 || mapping.Container > 65535 || !slices.Contains([]string{"tcp", "udp"}, mapping.Protocol) {
			return nil, invalid
		}
		port := strconv.Itoa(mapping.Host)
		key := port + "/" + mapping.Protocol
		if hostPorts[key] {
			return nil, invalid
		}
		hostPorts[key] = true
		address := net.JoinHostPort("127.0.0.1", port)
		if mapping.Protocol == "tcp" {
			listener, err := net.Listen("tcp4", address)
			if err != nil {
				return nil, conflict
			}
			listener.Close()
		} else {
			listener, err := net.ListenPacket("udp4", address)
			if err != nil {
				return nil, conflict
			}
			listener.Close()
		}
		exposed := strconv.Itoa(mapping.Container) + "/" + mapping.Protocol
		ports[exposed] = object{}
		list, _ := bindings[exposed].([]object)
		bindings[exposed] = append(list, object{"HostIp": "127.0.0.1", "HostPort": port})
	}
	host["PortBindings"] = bindings
	mounts := []object{}
	targets := map[string]bool{}
	for _, item := range config.Volumes {
		if !resourceName.MatchString(item.Volume) || !allowedVolumeTarget(item.Target) || targets[item.Target] {
			return nil, invalid
		}
		targets[item.Target] = true
		info, err := e.inspectRaw(ctx, "volumes", item.Volume)
		if err != nil {
			return nil, err
		}
		if info["Driver"] != "local" || len(obj(info["Options"])) != 0 {
			return nil, forbidden
		}
		mounts = append(mounts, object{"Type": "volume", "Source": item.Volume, "Target": item.Target, "ReadOnly": item.ReadOnly, "VolumeOptions": object{"NoCopy": true}})
	}
	for _, item := range config.Binds {
		for target := range targets {
			if item.Target == target || strings.HasPrefix(item.Target, target+"/") || strings.HasPrefix(target, item.Target+"/") {
				return nil, conflict
			}
		}
		if !allowedTarget(item.Target) {
			return nil, forbidden
		}
		source, err := e.bindSource(item)
		if err != nil {
			return nil, err
		}
		targets[item.Target] = true
		mounts = append(mounts, object{"Type": "bind", "Source": source, "Target": item.Target, "ReadOnly": item.ReadOnly,
			"BindOptions": object{"NonRecursive": true, "Propagation": "rprivate"}})
	}
	host["Mounts"] = mounts
	env := []string{}
	for k, v := range config.Env {
		if !resourceName.MatchString(k) || len(v) > 4096 || strings.ContainsRune(v, 0) {
			return nil, invalid
		}
		env = append(env, k+"="+v)
	}
	for k, v := range config.Labels {
		if !resourceName.MatchString(k) || len(v) > 512 || strings.HasPrefix(strings.ToLower(k), "com.docker.") || strings.HasPrefix(strings.ToLower(k), "io.vpshub.") {
			return nil, invalid
		}
	}
	if len(config.Binds) > 0 {
		if config.Labels == nil {
			config.Labels = map[string]string{}
		}
		spec, _ := json.Marshal(config.Binds)
		config.Labels[bindLabel] = string(spec)
	}
	var out object
	err = e.json(ctx, post, "/containers/create", query("name", r.Name), object{
		"Image": str(image["Id"]), "Cmd": config.Command, "Entrypoint": config.Entrypoint, "Env": env, "HostConfig": host,
		"ExposedPorts": ports, "User": config.User, "WorkingDir": config.WorkingDir, "Labels": config.Labels,
	}, &out)
	return copyFields(out, "Id"), err
}

func (e *engine) bindSource(item bindMount) (string, error) {
	source, err := files.OpenDockerInput(item.Root, e.statePath, e.administrator)
	if err != nil {
		return "", forbidden
	}
	defer source.Close()
	absolute, err := source.DockerBind(item.Path, item.ReadOnly)
	if err != nil {
		return "", forbidden
	}
	return absolute, nil
}

func (e *engine) startable(ctx context.Context, raw object) bool {
	host := obj(raw["HostConfig"])
	if boolValue(host["Privileged"]) || len(rows(host["CapAdd"])) > 0 || len(rows(host["Devices"])) > 0 ||
		len(rows(host["DeviceRequests"])) > 0 || len(rows(host["DeviceCgroupRules"])) > 0 || len(rows(host["VolumesFrom"])) > 0 ||
		len(obj(host["StorageOpt"])) > 0 || len(rows(host["GroupAdd"])) > 0 || str(host["Runtime"]) != "" && host["Runtime"] != "runc" {
		return false
	}
	for _, opt := range rows(host["SecurityOpt"]) {
		if !slices.Contains([]string{"no-new-privileges:true", "no-new-privileges"}, str(opt)) {
			return false
		}
	}
	for _, namespace := range []string{"PidMode", "IpcMode", "UTSMode", "NetworkMode", "UsernsMode", "CgroupnsMode"} {
		value := str(host[namespace])
		if value == "host" || strings.HasPrefix(value, "container:") {
			return false
		}
	}
	networkMode := str(host["NetworkMode"])
	if networkMode != "" && networkMode != "default" && networkMode != "none" && networkMode != "bridge" {
		network, err := e.inspectRaw(ctx, "networks", networkMode)
		if err != nil || network["Driver"] != "bridge" {
			return false
		}
	}
	for _, value := range rows(raw["Mounts"]) {
		m := obj(value)
		if m["Type"] == "bind" && allowedTarget(str(m["Destination"])) {
			if !e.verifyBind(raw, m) {
				return false
			}
			continue
		}
		if m["Type"] == "tmpfs" && allowedTarget(str(m["Destination"])) {
			continue
		}
		if m["Type"] != "volume" || !allowedVolumeTarget(str(m["Destination"])) {
			return false
		}
		volume, err := e.inspectRaw(ctx, "volumes", str(m["Name"]))
		if err != nil || volume["Driver"] != "local" || len(obj(volume["Options"])) != 0 {
			return false
		}
	}
	return true
}

func (e *engine) verifyBind(raw, mount object) bool {
	var items []bindMount
	if !decode([]byte(str(obj(obj(raw["Config"])["Labels"])[bindLabel])), &items) || len(items) > 20 {
		return false
	}
	for _, value := range rows(obj(raw["HostConfig"])["Mounts"]) {
		current := obj(value)
		if current["Type"] != "bind" || current["Target"] != mount["Destination"] || current["Source"] != mount["Source"] ||
			!boolValue(obj(current["BindOptions"])["NonRecursive"]) {
			continue
		}
		for _, item := range items {
			if item.Target == mount["Destination"] && item.ReadOnly != boolValue(mount["RW"]) {
				source, err := e.bindSource(item)
				return err == nil && source == mount["Source"]
			}
		}
	}
	return false
}

func (e *engine) containerAction(ctx context.Context, r request, id string) error {
	if !fullID.MatchString(id) {
		return invalid
	}
	raw, err := e.inspectRaw(ctx, "containers", id)
	if err != nil {
		return err
	}
	state := obj(raw["State"])
	switch r.Operation {
	case "start", "restart", "unpause":
		if !e.startable(ctx, raw) {
			return forbidden
		}
	case "remove":
		if boolValue(state["Running"]) || boolValue(state["Paused"]) || boolValue(state["Restarting"]) {
			return conflict
		}
		return e.json(ctx, remove, resourcePath("containers", id), query("v", "false", "force", "false"), nil, nil)
	}
	p := resourcePath("containers", id) + "/" + r.Operation
	switch r.Operation {
	case "start", "stop", "restart", "pause", "unpause", "kill":
		return e.json(ctx, post, p, nil, nil, nil)
	case "rename":
		if r.Name == "" {
			return invalid
		}
		return e.json(ctx, post, p, query("name", r.Name), nil, nil)
	case "update":
		var c struct {
			RestartPolicy string
			MemoryBytes   *int64
			NanoCpus      *int64
		}
		if !decode(r.Config, &c) {
			return invalid
		}
		if c.RestartPolicy != "" && c.RestartPolicy != "no" && !e.startable(ctx, raw) {
			return forbidden
		}
		config := obj(raw["HostConfig"])
		memory, _ := config["Memory"].(float64)
		cpu, _ := config["NanoCpus"].(float64)
		if c.MemoryBytes != nil {
			memory = float64(*c.MemoryBytes)
		}
		if c.NanoCpus != nil {
			cpu = float64(*c.NanoCpus)
		}
		update, err := limits(c.RestartPolicy, int64(memory), int64(cpu))
		if err != nil {
			return err
		}
		if c.MemoryBytes == nil {
			delete(update, "Memory")
		}
		if c.NanoCpus == nil {
			delete(update, "NanoCpus")
		}
		if len(update) == 0 {
			return invalid
		}
		return e.json(ctx, post, p, nil, update, nil)
	default:
		return invalid
	}
}

func (e *engine) mutate(ctx context.Context, r request, _ bool) (any, error) {
	if r.Kind == "containers" {
		if r.Operation == "create" {
			return e.createContainer(ctx, r)
		}
		ids := r.IDs
		if len(ids) == 0 {
			ids = []string{r.ID}
		}
		if len(ids) > 1 && !slices.Contains([]string{"start", "stop", "restart", "pause", "unpause", "kill", "remove"}, r.Operation) {
			return nil, invalid
		}
		return batch(ctx, ids, func(id string) error { return e.containerAction(ctx, r, id) })
	}
	if r.Kind == "compose" && slices.Contains([]string{"start", "stop", "restart", "down"}, r.Operation) {
		if r.ID == "" {
			return nil, invalid
		}
		containers, err := e.resources(ctx, "containers")
		if err != nil {
			return nil, err
		}
		ids := []string{}
		for _, c := range containers {
			labels := obj(c["Labels"])
			if labels["com.docker.compose.project"] == r.ID && (r.Name == "" || labels["com.docker.compose.service"] == r.Name) {
				ids = append(ids, str(c["Id"]))
			}
		}
		if len(ids) > 20 {
			return nil, tooLarge
		}
		if len(ids) == 0 {
			return nil, notFound
		}
		if r.Operation != "down" {
			return batch(ctx, ids, func(id string) error { return e.containerAction(ctx, r, id) })
		}
		// Project containers only. Preserve named volumes and networks.
		if r.Name != "" {
			return nil, invalid
		}
		return batch(ctx, ids, func(id string) error {
			raw, err := e.inspectRaw(ctx, "containers", id)
			if err != nil {
				return err
			}
			if boolValue(obj(raw["State"])["Running"]) {
				if err := e.containerAction(ctx, request{Operation: "stop"}, id); err != nil {
					return err
				}
			}
			return e.containerAction(ctx, request{Operation: "remove"}, id)
		})
	}
	switch r.Kind {
	case "images":
		switch r.Operation {
		case "build-image":
			return e.buildImage(ctx, r)
		case "pull":
			if r.Image == "" {
				return nil, invalid
			}
			resp, err := e.response(ctx, post, "/images/create", query("fromImage", r.Image), nil)
			if err != nil {
				return nil, err
			}
			defer resp.Body.Close()
			limited := &io.LimitedReader{R: resp.Body, N: bodyLimit}
			d := json.NewDecoder(limited)
			layers := map[string]string{}
			emit(ctx, "pull", "running")
			for {
				var progress struct {
					ID     string
					Status string
					Error  string
				}
				err = d.Decode(&progress)
				if err == io.EOF && limited.N > 0 {
					break
				}
				if limited.N <= 0 {
					return nil, tooLarge
				}
				if err != nil || progress.Error != "" {
					emit(ctx, "pull", "failed")
					return nil, unavailable
				}
				if len(layers) < 128 && resourceName.MatchString(progress.ID) && slices.Contains([]string{"Downloading", "Download complete", "Extracting", "Pull complete", "Already exists", "Verifying Checksum", "Waiting", "Pulling fs layer"}, progress.Status) {
					layers[progress.ID] = progress.Status
					emit(ctx, progress.ID, dockerProgress[strings.ToLower(progress.Status)])
				}
			}
			emit(ctx, "pull", "done")
			return object{"layers": layers}, nil
		case "tag":
			if !strings.HasPrefix(r.ID, "sha256:") || r.Image == "" || strings.Contains(r.Image, "@") {
				return nil, invalid
			}
			repo, tag := r.Image, "latest"
			if last := strings.LastIndex(repo, ":"); last > strings.LastIndex(repo, "/") {
				repo, tag = repo[:last], repo[last+1:]
			}
			if repo == "" || !resourceName.MatchString(tag) {
				return nil, invalid
			}
			if _, err := e.inspectRaw(ctx, "images", r.Image); err == nil {
				return nil, conflict
			} else if err != notFound {
				return nil, err
			}
			return object{"ok": true}, e.json(ctx, post, resourcePath("images", r.ID)+"/tag", query("repo", repo, "tag", tag), nil, nil)
		}
	case "volumes":
		if r.Operation == "create" && r.Name != "" {
			if _, err := e.inspectRaw(ctx, "volumes", r.Name); err == nil {
				return nil, conflict
			} else if err != notFound {
				return nil, err
			}
			var out object
			err := e.json(ctx, post, "/volumes/create", nil, object{"Name": r.Name, "Driver": "local"}, &out)
			return copyFields(out, "Name"), err
		}
	case "networks":
		switch r.Operation {
		case "create":
			if r.Name == "" {
				return nil, invalid
			}
			var out object
			err := e.json(ctx, post, "/networks/create", nil, object{"Name": r.Name, "Driver": "bridge", "CheckDuplicate": true}, &out)
			return copyFields(out, "Id"), err
		case "connect", "disconnect":
			if !fullID.MatchString(r.ID) || len(r.IDs) != 1 || !fullID.MatchString(r.IDs[0]) {
				return nil, invalid
			}
			network, err := e.inspectRaw(ctx, "networks", r.ID)
			if err != nil {
				return nil, err
			}
			if network["Driver"] != "bridge" {
				return nil, forbidden
			}
			if r.Operation == "connect" {
				container, err := e.inspectRaw(ctx, "containers", r.IDs[0])
				if err != nil {
					return nil, err
				}
				if !e.startable(ctx, container) {
					return nil, forbidden
				}
			}
			return object{"ok": true}, e.json(ctx, post, resourcePath("networks", r.ID)+"/"+r.Operation, nil, object{"Container": r.IDs[0]}, nil)
		}
	}
	if r.Operation == "remove" && r.ID != "" {
		return object{"ok": true}, e.deleteResource(ctx, r.Kind, r.ID)
	}
	return nil, invalid
}

func batch(ctx context.Context, ids []string, apply func(string) error) (any, error) {
	results := []object{}
	for _, id := range ids {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		err := apply(id)
		if len(ids) == 1 && err != nil {
			return nil, err
		}
		_, code := result(nil, err)
		results = append(results, object{"id": id, "ok": err == nil, "errorCode": code})
	}
	return object{"items": results}, nil
}

func (e *engine) deleteResource(ctx context.Context, kind, id string) error {
	raw, err := e.inspectRaw(ctx, kind, id)
	if err != nil {
		return err
	}
	switch kind {
	case "images":
		if !strings.HasPrefix(id, "sha256:") {
			return invalid
		}
		containers, err := e.resources(ctx, "containers")
		if err != nil {
			return err
		}
		for _, container := range containers {
			if container["ImageID"] == id {
				return conflict
			}
		}
	case "volumes":
		if raw["Driver"] != "local" || len(obj(raw["Options"])) != 0 {
			return forbidden
		}
	case "networks":
		if !fullID.MatchString(id) || slices.Contains([]string{"bridge", "host", "none", "ingress", "docker_gwbridge"}, str(raw["Name"])) || raw["Driver"] != "bridge" {
			return forbidden
		}
		if len(obj(raw["Containers"])) > 0 {
			return conflict
		}
	default:
		return invalid
	}
	return e.json(ctx, remove, resourcePath(kind, id), nil, nil, nil)
}

func (e *engine) disk(ctx context.Context, r request) (any, error) {
	if r.Operation == "prune-build-cache" {
		var response object
		err := e.json(ctx, post, "/build/prune", query("all", "false", "filters", `{"until":["168h"]}`), nil, &response)
		return copyFields(response, "SpaceReclaimed"), err
	}
	if r.Operation == "cleanup" {
		if len(r.IDs) == 0 || !slices.Contains([]string{"images", "containers", "volumes", "networks"}, r.Kind) {
			return nil, invalid
		}
		return batch(ctx, r.IDs, func(id string) error {
			if r.Kind == "containers" {
				return e.containerAction(ctx, request{Operation: "remove"}, id)
			}
			return e.deleteResource(ctx, r.Kind, id)
		})
	}
	var raw object
	if err := e.json(ctx, get, "/system/df", nil, nil, &raw); err != nil {
		return nil, err
	}
	usage := copyFields(raw, "LayersSize")
	candidates := []object{}
	for _, kind := range []string{"Images", "Containers", "Volumes", "BuildCache"} {
		var total float64
		for _, entry := range rows(raw[kind]) {
			item := obj(entry)
			size, _ := item["Size"].(float64)
			if kind == "Containers" {
				size, _ = item["SizeRw"].(float64)
			}
			if kind == "Volumes" {
				size, _ = obj(item["UsageData"])["Size"].(float64)
			}
			total += max(0, size)
			if r.Operation != "cleanup-preview" || !strings.EqualFold(r.Kind, kind) || len(candidates) >= 100 {
				continue
			}
			id, name, unused := str(item["Id"]), firstString(item["Names"]), false
			switch kind {
			case "Images":
				unused = item["Containers"] == float64(0)
				name = firstString(item["RepoTags"])
			case "Containers":
				unused = slices.Contains([]string{"exited", "dead", "created"}, str(item["State"]))
			case "Volumes":
				unused = obj(item["UsageData"])["RefCount"] == float64(0) && item["Driver"] == "local"
				id, name = str(item["Name"]), str(item["Name"])
			}
			if unused && id != "" {
				candidates = append(candidates, object{"id": id, "name": name, "size": max(0, size)})
			}
		}
		usage[kind] = total
	}
	if r.Operation == "cleanup-preview" && r.Kind == "networks" {
		networks, err := e.resources(ctx, "networks")
		if err != nil {
			return nil, err
		}
		for _, network := range networks {
			id, name := str(network["Id"]), str(network["Name"])
			if len(candidates) >= 100 {
				break
			}
			if network["Driver"] != "bridge" || slices.Contains([]string{"bridge", "host", "none", "ingress", "docker_gwbridge"}, name) {
				continue
			}
			item, err := e.inspectRaw(ctx, "networks", id)
			if err != nil {
				return nil, err
			}
			if len(obj(item["Containers"])) == 0 {
				candidates = append(candidates, object{"id": id, "name": name})
			}
		}
	}
	return object{"usage": usage, "items": candidates}, nil
}

func daemon(ctx context.Context, r request, admin bool) (any, error) {
	if !admin || os.Geteuid() != 0 {
		return nil, forbidden
	}
	if _, err := os.Stat("/run/systemd/system"); err != nil {
		return nil, unavailable
	}
	sub := strings.TrimPrefix(r.Operation, "daemon-")
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	switch sub {
	case "start", "stop", "restart":
		if err := trustedCommand(ctx, "/usr/bin/systemctl", sub, "docker.service").Run(); err != nil {
			return nil, unavailable
		}
		return object{"ok": true}, nil
	case "logs":
		tail := r.Tail
		if tail == 0 {
			tail = 100
		}
		cmd := trustedCommand(ctx, "/usr/bin/journalctl", "-u", "docker.service", "-n", strconv.Itoa(tail), "--no-pager", "-o", "short-iso")
		out, err := cmd.StdoutPipe()
		if err != nil || cmd.Start() != nil {
			return nil, unavailable
		}
		raw, readErr := io.ReadAll(io.LimitReader(out, 256*1024+1))
		out.Close()
		waitErr := cmd.Wait()
		if len(raw) > 256*1024 {
			return nil, tooLarge
		}
		if readErr != nil || waitErr != nil {
			return nil, unavailable
		}
		lines := strings.Split(strings.TrimSpace(string(raw)), "\n")
		for i, line := range lines {
			if secretLine.MatchString(line) {
				lines[i] = "[đã che]"
			}
		}
		return object{"lines": lines}, nil
	}
	return nil, invalid
}
