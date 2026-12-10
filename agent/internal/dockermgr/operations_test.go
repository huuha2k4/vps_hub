package dockermgr

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"os"
	"strings"
	"testing"
	"time"
)

func TestAuthorizationBoundary(t *testing.T) {
	for _, input := range []string{
		`{"operation":"exec","kind":"containers"}`,
		`{"operation":"remove","kind":"volumes","id":"test"}`,
		`{"operation":"stop","id":"../../test","confirm":true}`,
		`{"operation":"daemon-restart","confirm":true,"command":"env"}`,
	} {
		if _, code := Execute(context.Background(), "DOCKER_WRITE", []byte(input), true); code != string(invalid) {
			t.Fatalf("unsafe input accepted: %s", input)
		}
	}
	if _, code := Execute(context.Background(), "DOCKER_WRITE", []byte(`{"operation":"daemon-stop","confirm":true}`), false); code != string(forbidden) {
		t.Fatalf("standard daemon management: %s", code)
	}
	for _, target := range []string{"/", "/etc", "/run/docker.sock", "/var/run/docker.sock", "/proc/1", "/home/../sys/a"} {
		if allowedTarget(target) {
			t.Fatalf("protected target accepted: %s", target)
		}
	}
	var config containerConfig
	if decode([]byte(`{"privileged":true}`), &config) || decode([]byte(`{"volumes":[{"volume":"test","target":"/tmp","source":"/"}]}`), &config) {
		t.Fatal("unknown container config accepted")
	}
}

func TestIsolatedEngine(t *testing.T) {
	socket := os.Getenv("VPSHUB_DOCKER_TEST_SOCKET")
	if socket == "" {
		t.Skip("requires an isolated Docker daemon")
	}
	if socket != "/shared/docker.sock" {
		t.Fatal("this test requires a dedicated daemon mounted at /shared/docker.sock")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	e := openEngine(socket)
	defer e.client.CloseIdleConnections()
	version, err := e.negotiate(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("Engine %s API %s", version["Version"], version["ApiVersion"])
	run := func(r request) object {
		t.Helper()
		start := time.Now()
		data, err := e.run(ctx, r, true)
		if err != nil {
			t.Fatalf("%s/%s: %v", r.Kind, r.Operation, err)
		}
		t.Logf("%s/%s %s", r.Kind, r.Operation, time.Since(start).Round(time.Millisecond))
		return obj(data)
	}
	expect := func(r request, want fault) {
		t.Helper()
		if _, err := e.run(ctx, r, true); !errors.Is(err, want) {
			t.Fatalf("%s/%s error %v; want %v", r.Kind, r.Operation, err, want)
		}
	}
	const image = "alpine:3.22"
	run(request{Kind: "images", Operation: "pull", Image: image})
	imageInfo, err := e.inspectRaw(ctx, "images", image)
	if err != nil {
		t.Fatal(err)
	}
	imageID := str(imageInfo["Id"])
	tag := "vpshub-phase41:fixture-" + time.Now().UTC().Format("150405.000000000")
	run(request{Kind: "images", Operation: "tag", ID: imageID, Image: tag})
	t.Cleanup(func() { _ = e.json(context.Background(), remove, resourcePath("images", tag), nil, nil, nil) })
	run(request{Kind: "volumes", Operation: "create", Name: "vpshub-phase41-volume"})
	network := str(run(request{Kind: "networks", Operation: "create", Name: "vpshub-phase41-network"})["Id"])
	config := json.RawMessage(`{"command":["sh","-c","printf 'stdout-ready\\n'; printf 'stderr-ready\\n' >&2; printf 'password=%s\\n' \"$FIXTURE_PASSWORD\"; sleep 90"],"env":{"FIXTURE_PASSWORD":"fixture-secret-value"},"volumes":[{"volume":"vpshub-phase41-volume","target":"/data"}]}`)
	creation := request{Kind: "containers", Operation: "create", Name: "vpshub-phase41-container", Image: image, Config: config}
	id := str(run(creation)["Id"])
	if !fullID.MatchString(id) || !fullID.MatchString(network) {
		t.Fatal("missing IDs")
	}
	expect(creation, conflict)
	expect(request{Kind: "containers", Operation: "create", Name: "vpshub-no-image", Image: "vpshub-image-missing:fixture", Config: json.RawMessage("{}")}, notFound)
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port, _ := json.Marshal(object{"ports": []object{{"host": listener.Addr().(*net.TCPAddr).Port, "container": 80}}})
	expect(request{Kind: "containers", Operation: "create", Name: "vpshub-port-busy", Image: image, Config: port}, conflict)
	listener.Close()
	run(request{Kind: "containers", Operation: "list", Search: "PHASE41", Page: 1, Limit: 1})
	run(request{Kind: "containers", Operation: "start", ID: id})
	run(request{Kind: "networks", Operation: "connect", ID: network, IDs: []string{id}})
	run(request{Kind: "containers", Operation: "stats", ID: id})
	start := time.Now()
	var logs string
	for time.Since(start) < 3*time.Second {
		logs = jsonText(run(request{Kind: "containers", Operation: "logs", ID: id, Tail: 100}))
		if strings.Contains(logs, "stderr-ready") {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if !strings.Contains(logs, "stdout-ready") || !strings.Contains(logs, "stderr-ready") || strings.Contains(logs, "fixture-secret-value") {
		t.Fatalf("unexpected log output")
	}
	if inspect := jsonText(run(request{Kind: "containers", Operation: "inspect", ID: id})); strings.Contains(inspect, "fixture-secret-value") {
		t.Fatal("inspect leaked environment")
	}
	expect(request{Kind: "containers", Operation: "remove", ID: id, Confirm: true}, conflict)
	expect(request{Kind: "volumes", Operation: "remove", ID: "vpshub-phase41-volume", Confirm: true}, conflict)
	expect(request{Kind: "images", Operation: "remove", ID: imageID, Confirm: true}, conflict)
	run(request{Kind: "containers", Operation: "pause", ID: id, Confirm: true})
	run(request{Kind: "containers", Operation: "unpause", ID: id})
	run(request{Kind: "containers", Operation: "restart", ID: id, Confirm: true})
	run(request{Kind: "containers", Operation: "rename", ID: id, Name: "vpshub-phase41-renamed"})
	run(request{Kind: "containers", Operation: "update", ID: id, Config: json.RawMessage(`{"restartPolicy":"no"}`)})
	run(request{Kind: "networks", Operation: "disconnect", ID: network, IDs: []string{id}, Confirm: true})
	run(request{Kind: "containers", Operation: "kill", ID: id, Confirm: true})
	run(request{Operation: "cleanup-preview", Kind: "containers"})
	run(request{Operation: "cleanup", Kind: "containers", IDs: []string{id}, Confirm: true})
	run(request{Kind: "volumes", Operation: "inspect", ID: "vpshub-phase41-volume"})
	run(request{Kind: "volumes", Operation: "remove", ID: "vpshub-phase41-volume", Confirm: true})
	run(request{Kind: "networks", Operation: "remove", ID: network, Confirm: true})
	run(request{Operation: "disk"})
	const removable = "hello-world:latest"
	run(request{Kind: "images", Operation: "pull", Image: removable})
	unused, err := e.inspectRaw(ctx, "images", removable)
	if err != nil {
		t.Fatal(err)
	}
	run(request{Kind: "images", Operation: "remove", ID: str(unused["Id"]), Confirm: true})
	run(request{Operation: "prune-build-cache", Confirm: true})
	if project := os.Getenv("VPSHUB_DOCKER_COMPOSE_FIXTURE"); project != "" {
		items := run(request{Operation: "list", Kind: "compose", Search: project})["items"].([]object)
		if len(items) != 1 || len(items[0]["services"].([]object)) != 2 {
			t.Fatal("expected one Compose fixture with two services")
		}
		run(request{Operation: "kill", Kind: "containers", ID: str(items[0]["services"].([]object)[0]["id"]), Confirm: true})
		run(request{Operation: "start", Kind: "compose", ID: project, Name: str(items[0]["services"].([]object)[0]["name"])})
		run(request{Operation: "down", Kind: "compose", ID: project, Confirm: true})
		if total := run(request{Operation: "list", Kind: "compose", Search: project})["total"]; total != 0 {
			t.Fatal("Compose fixture containers still present after down")
		}
	}
}
