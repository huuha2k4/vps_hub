package dockermgr

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestComposeSourcePolicy(t *testing.T) {
	for _, yaml := range []string{
		"include: [/etc/shadow]\nservices: {}",
		"services: { x: { extends: { file: /etc/shadow, service: x } } }",
		"services: { x: { image: alpine, privileged: true } }",
		"services: { x: { image: alpine, env_file: [/etc/shadow] } }",
		"services: { x: { build: { context: '.', additional_contexts: { host: '/' } } } }",
		"volumes: {x: {driver_opts: {device: '/'}}}",
		"services: { x: &base { image: alpine }, y: *base }",
		"services: { x: { image: alpine, image: busybox } }",
	} {
		if validateComposeSource([]byte(yaml)) {
			t.Fatalf("accepted forbidden input: %s", yaml)
		}
	}
	if !validateComposeSource([]byte("services: { x: { image: alpine, environment: { MODE: ${MODE} } } }")) {
		// Flow scalar interpolation needs YAML quoting.
		if !validateComposeSource([]byte("services:\n  x:\n    image: alpine\n    environment:\n      MODE: ${MODE}\n")) {
			t.Fatal("safe Compose rejected")
		}
	}
	if _, err := sanitizeDotenv([]byte("COMPOSE_FILE=/etc/shadow")); err == nil {
		t.Fatal("accepted control env")
	}
	for _, value := range []string{"../private", "/etc", "https://example.test/repository", "git@github.com:owner/repo", "/tmp/staging/../../etc"} {
		if _, ok := buildPath(value, "/tmp/staging"); ok {
			t.Fatalf("accepted outside context %s", value)
		}
	}
}

func TestComposeProgressExcludesRawOutput(t *testing.T) {
	ctx, progress := WithProgress(context.Background())
	writer := &composeProgressWriter{ctx: ctx}
	writer.Write([]byte("{\"id\":\"private-app-secret\",\"text\":\"Starting\"}\n"))
	writer.Write([]byte("{\"vertexes\":[{\"digest\":\"build-id\",\"name\":\"RUN PASSWORD=demo\",\"error\":\"stored-secret\"}]}\n"))
	events := progress.Snapshot(true)
	if len(events) != 2 || events[0].Status != "starting" || events[1].Status != "failed" {
		t.Fatal(events)
	}
	serialized, _ := json.Marshal(events)
	if strings.Contains(string(serialized), "secret") || strings.Contains(string(serialized), "PASSWORD") {
		t.Fatal("progress leaked raw text")
	}
	if progress.Snapshot(true) != nil {
		t.Fatal("unchanged progress queued")
	}
}

func TestComposeIsolatedProject(t *testing.T) {
	if os.Getenv("VPSHUB_COMPOSE_TEST") != "1" {
		t.Skip("requires dedicated Docker-in-Docker fixture")
	}
	if os.Geteuid() != 0 {
		t.Fatal("requires Administrator fixture")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Minute)
	defer cancel()
	project, err := os.MkdirTemp("/opt", "compose-phase41-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(project)
	write := func(name, body string) {
		t.Helper()
		target := filepath.Join(project, name)
		if err := os.MkdirAll(filepath.Dir(target), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(target, []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write("compose.yaml", `services:
  frontend:
    build: ./frontend
    ports: ["18080:80"]
  backend:
    build: ./backend
    environment:
      APP_MARKER: ${FIXTURE_MARKER}
  pg:
    image: postgres:17-alpine
    environment:
      POSTGRES_PASSWORD: ${FIXTURE_PASSWORD}
    volumes: ["pgdata:/var/lib/postgresql/data"]
  redis:
    image: redis:7-alpine
volumes:
  pgdata: {}
`)
	write("override.yml", "services:\n  backend:\n    restart: unless-stopped\n")
	write(".env", "FIXTURE_MARKER=compose-marker\nFIXTURE_PASSWORD=local-fixture-only\n")
	for _, service := range []string{"frontend", "backend"} {
		write(service+"/Dockerfile", "FROM busybox:1.37\nCOPY index.html /www/index.html\nCMD [\"httpd\",\"-f\",\"-p\",\"80\",\"-h\",\"/www\"]\n")
		write(service+"/index.html", service+"-before")
	}
	relative := strings.TrimPrefix(project, "/")
	input := composeInput{Root: "filesystem", Files: []string{relative + "/compose.yaml", relative + "/override.yml"}, Env: relative + "/.env"}
	e := openEngine(socketPath)
	defer e.client.CloseIdleConnections()
	if _, err := e.negotiate(ctx); err != nil {
		t.Fatal(err)
	}
	run := func(action, service string) object {
		t.Helper()
		input.Service = service
		config, _ := json.Marshal(input)
		work, progress := WithProgress(ctx)
		result, err := e.compose(work, request{Operation: "compose-" + action, Config: config}, true, "")
		if err != nil {
			t.Fatalf("%s/%s: %v; progress=%v", action, service, err, progress.Snapshot(false))
		}
		t.Logf("%s/%s: %v", action, service, progress.Snapshot(false))
		return obj(result)
	}
	if got := run("validate", "")["projectState"]; got != "not-deployed" {
		t.Fatal(got)
	}
	run("pull", "")
	run("build", "")
	deployed := run("up", "")
	if deployed["projectState"] != "running" {
		t.Fatal(deployed)
	}
	inspectID := func(out object, service string) string {
		for _, item := range out["items"].([]object) {
			if item["name"] == service {
				return str(item["id"])
			}
		}
		t.Fatal("service not found: " + service)
		return ""
	}
	docker := func(args ...string) (string, error) {
		cmd := exec.CommandContext(ctx, "/usr/bin/docker", args...)
		returned, err := cmd.Output()
		return strings.TrimSpace(string(returned)), err
	}
	backendID := inspectID(deployed, "backend")
	if got, err := docker("exec", backendID, "cat", "/www/index.html"); err != nil || got != "backend-before" {
		t.Fatal(got, err)
	}
	if got, err := docker("exec", backendID, "printenv", "APP_MARKER"); err != nil || got != "compose-marker" {
		t.Fatal(got, err)
	}
	pg := inspectID(deployed, "pg")
	psql := func(id, sql string) string {
		t.Helper()
		for i := 0; i < 25; i++ {
			if got, err := docker("exec", id, "psql", "-U", "postgres", "-Atc", sql); err == nil {
				return got
			}
			time.Sleep(time.Second)
		}
		t.Fatal("postgres not ready")
		return ""
	}
	psql(pg, "CREATE TABLE IF NOT EXISTS fixture (value text); INSERT INTO fixture VALUES ('retained');")
	write("backend/index.html", "backend-after")
	deployed = run("redeploy", "backend")
	backendID = inspectID(deployed, "backend")
	if got, err := docker("exec", backendID, "cat", "/www/index.html"); err != nil || got != "backend-after" {
		t.Fatal(got, err)
	}
	run("stop", "frontend")
	run("start", "frontend")
	run("restart", "frontend")
	run("recreate", "frontend")
	if got := run("down", "")["projectState"]; got != "not-deployed" {
		t.Fatal(got)
	}
	pg = inspectID(run("up", ""), "pg")
	if got := psql(pg, "SELECT value FROM fixture;"); !strings.Contains(got, "retained") {
		t.Fatal(got)
	}
	run("down", "")
	write("unsafe.yml", "services:\n  frontend:\n    volumes: [\"/:/host\"]\n")
	input.Files = []string{relative + "/compose.yaml", relative + "/unsafe.yml"}
	config, _ := json.Marshal(input)
	if _, err := e.compose(ctx, request{Operation: "compose-validate", Config: config}, true, ""); !errors.Is(err, forbidden) {
		t.Fatalf("unsafe mount: %v", err)
	}
}

func TestDockerIsolatedBindAndBuild(t *testing.T) {
	if os.Getenv("VPSHUB_COMPOSE_TEST") != "1" {
		t.Skip("requires dedicated Docker-in-Docker fixture")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	project, err := os.MkdirTemp("/opt", "vpshub-bind-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(project)
	if err := os.Mkdir(filepath.Join(project, "frontend"), 0755); err != nil {
		t.Fatal(err)
	}
	for name, data := range map[string]string{"frontend/index.html": "frontend-before", "frontend/Dockerfile": "FROM busybox:1.37\nCOPY index.html /www/index.html\n", ".env": "ONLY_FIXTURE=yes\n"} {
		if err := os.WriteFile(filepath.Join(project, name), []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
	}
	relative := strings.TrimPrefix(project, "/")
	e := openEngine(socketPath)
	defer e.client.CloseIdleConnections()
	if _, err := e.negotiate(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := e.mutate(ctx, request{Operation: "pull", Kind: "images", Image: "busybox:1.37"}, true); err != nil {
		t.Fatal(err)
	}
	e.administrator = true
	bindPath := relative + "/frontend/index.html"
	bindConfig, _ := json.Marshal(containerConfig{Binds: []bindMount{{Root: "filesystem", Path: bindPath, Target: "/mnt/index.html", ReadOnly: true}},
		Command: []string{"cat", "/mnt/index.html"}})
	created, err := e.createContainer(ctx, request{Kind: "containers", Operation: "create", Name: "bind-fixture-" + filepath.Base(project),
		Image: "busybox:1.37", Config: bindConfig})
	if err != nil {
		t.Fatalf("create bind fixture: %v", err)
	}
	id := str(obj(created)["Id"])
	if err := e.containerAction(ctx, request{Operation: "start"}, id); err != nil {
		t.Fatalf("start bind fixture: %v", err)
	}
	for attempt := 0; attempt < 10; attempt++ {
		logs, _ := e.logs(ctx, request{Kind: "containers", ID: id})
		if strings.Contains(jsonText(logs), "frontend-before") {
			break
		}
		if attempt == 9 {
			t.Fatal("bind file was not visible to container")
		}
		time.Sleep(200 * time.Millisecond)
	}
	if err := e.containerAction(ctx, request{Operation: "remove"}, id); err != nil {
		t.Fatal(err)
	}
	writableConfig, _ := json.Marshal(containerConfig{
		Binds:   []bindMount{{Root: "filesystem", Path: bindPath, Target: "/mnt/index.html"}},
		Command: []string{"sh", "-c", "printf updated >/mnt/index.html"},
	})
	created, err = e.createContainer(ctx, request{Kind: "containers", Operation: "create", Name: "bind-write-" + filepath.Base(project),
		Image: "busybox:1.37", Config: writableConfig})
	if err != nil {
		t.Fatalf("create read-write bind fixture: %v", err)
	}
	id = str(obj(created)["Id"])
	if err := e.containerAction(ctx, request{Operation: "start"}, id); err != nil {
		t.Fatal(err)
	}
	for attempt := 0; attempt < 10; attempt++ {
		data, _ := os.ReadFile(filepath.Join(project, "frontend/index.html"))
		if string(data) == "updated" {
			break
		}
		if attempt == 9 {
			t.Fatal("write inside container did not reach approved source")
		}
		time.Sleep(200 * time.Millisecond)
	}
	if err := e.containerAction(ctx, request{Operation: "remove"}, id); err != nil {
		t.Fatal(err)
	}
	secure := bindMount{Root: "filesystem", Path: relative + "/.env", Target: "/mnt/secret", ReadOnly: true}
	if _, err := e.bindSource(secure); !errors.Is(err, forbidden) {
		t.Fatalf("sensitive bind: %v", err)
	}
	if err := os.Symlink("/etc", filepath.Join(project, "outside")); err != nil {
		t.Fatal(err)
	}
	secure.Path = relative + "/outside"
	if _, err := e.bindSource(secure); !errors.Is(err, forbidden) {
		t.Fatalf("symlink bind: %v", err)
	}
	if _, err := e.buildImage(ctx, request{Image: "compose-standalone:" + filepath.Base(project),
		Config: json.RawMessage(`{"root":"filesystem","context":"` + relative + `/frontend"}`)}); err != nil {
		t.Fatalf("standalone image build: %v", err)
	}
	if err := os.WriteFile(filepath.Join(project, "frontend/Dockerfile"), []byte("FROM busybox:1.37\nRUN exit 7\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := e.buildImage(ctx, request{Image: "compose-failing:" + filepath.Base(project),
		Config: json.RawMessage(`{"root":"filesystem","context":"` + relative + `/frontend"}`)}); !errors.Is(err, fault("DOCKER_BUILD_FAILED")) {
		t.Fatalf("failed build returned %v", err)
	}
}
