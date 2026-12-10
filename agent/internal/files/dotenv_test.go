package files

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"golang.org/x/sys/unix"
)

func TestDotenvFileOperationsByProfile(t *testing.T) {
	workspace := fileFixture(t)
	project := filepath.Join(workspace, "backend")
	if err := os.MkdirAll(filepath.Join(project, "config"), 0700); err != nil {
		t.Fatal(err)
	}
	const original = "DEMO_VALUE=dotenv-regression-fixture\n"
	for _, name := range []string{".env", ".env.local", ".env.production", ".env.example", "main.txt"} {
		writeFixture(t, filepath.Join(project, name), []byte(original))
	}
	ctx := context.Background()
	adminPath := strings.TrimPrefix(project, "/")
	admin := func(action string, input request, want string) map[string]any {
		t.Helper()
		input.Root = "filesystem"
		data, err := json.Marshal(input)
		if err != nil {
			t.Fatal(err)
		}
		result, code, diagnostic := ExecuteDiagnosed(ctx, action, data, "", true)
		if code != want {
			t.Fatalf("%s returned %q, want %q (%s: %s)", action, code, want, diagnostic.Stage, diagnostic.Cause)
		}
		if code != "" {
			return nil
		}
		return result.(map[string]any)
	}
	list := admin("FILE_LIST", request{Path: adminPath, Hidden: true}, "")
	entries := list["entries"].([]Entry)
	var names []string
	for _, entry := range entries {
		names = append(names, entry.Name)
		if dotenvName(entry.Name) && (!entry.Hidden || !entry.Readable || !entry.Writable || entry.Actions == nil ||
			!entry.Actions.Edit || !entry.Actions.Change || !entry.Actions.Copy) {
			t.Fatalf("wrong dotenv capabilities: %+v", entry)
		}
	}
	listed, err := exec.Command("ls", "-1A", "--", project).Output()
	if err != nil {
		t.Fatal(err)
	}
	wantNames := strings.Split(strings.TrimSpace(string(listed)), "\n")
	slices.Sort(names)
	slices.Sort(wantNames)
	if list["total"] != len(wantNames) || !slices.Equal(names, wantNames) {
		t.Fatalf("listing differs from ls -A: got %v (%v), want %v", names, list["total"], wantNames)
	}
	encoded, err := json.Marshal(list)
	if err != nil || strings.Contains(string(encoded), "dotenv-regression-fixture") {
		t.Fatal("FILE_LIST included content or produced invalid metadata")
	}
	if hiddenOff := admin("FILE_LIST", request{Path: adminPath}, ""); hiddenOff["total"] != 2 {
		t.Fatalf("hidden toggle did not filter dotfiles: %v", hiddenOff["total"])
	}

	t.Run("Standard workspace", func(t *testing.T) {
		standardList := runFixture(t, ctx, "FILE_LIST", request{Root: "work", Path: "backend", Hidden: true}, "").(map[string]any)
		if standardList["total"] != 3 {
			t.Fatalf("unexpected Standard count: %v", standardList["total"])
		}
		runFixture(t, ctx, "FILE_READ", request{Root: "work", Path: "backend/.env.example"}, "")
		for _, action := range []string{"FILE_STAT", "FILE_READ", "FILE_EDIT", "FILE_SAVE", "FILE_RENAME", "FILE_COPY", "FILE_MOVE"} {
			runFixture(t, ctx, action, request{Root: "work", Path: "backend/.env"}, forbidden)
		}
		runFixture(t, ctx, "FILE_DELETE", request{Root: "work", Paths: []string{"backend/.env"}}, forbidden)
		runFixture(t, ctx, "FILE_CREATE", request{Root: "work", Path: "backend", Name: ".env.new"}, forbidden)
		for _, action := range []string{"FILE_RENAME", "FILE_COPY", "FILE_MOVE"} {
			runFixture(t, ctx, action, request{Root: "work", Path: "backend/main.txt", Destination: "backend/.env.new"}, forbidden)
		}
	})
	writeFixture(t, os.Getenv("VPSHUB_FILE_ROOTS_FILE"), []byte(`{"fullFilesystem":true}`))
	standardFull := runFixture(t, ctx, "FILE_LIST", request{Root: "filesystem", Path: adminPath, Hidden: true}, "").(map[string]any)
	if standardFull["total"] != 3 {
		t.Fatalf("unexpected Standard full-filesystem count: %v", standardFull["total"])
	}
	runFixture(t, ctx, "FILE_READ", request{Root: "filesystem", Path: path.Join(adminPath, ".env")}, forbidden)

	env := path.Join(adminPath, ".env")
	if stat := admin("FILE_STAT", request{Path: env}, ""); stat["entry"].(Entry).Name != ".env" || stat["content"] != nil {
		t.Fatal("FILE_STAT returned unexpected data")
	}
	if read := admin("FILE_READ", request{Path: env}, ""); read["content"] != original {
		t.Fatal("FILE_READ did not return the explicitly opened dotenv file")
	}
	edited := admin("FILE_EDIT", request{Path: env}, "")
	const changed = "DEMO_VALUE=updated\n"
	save := request{Path: env, Revision: edited["revision"].(string), Content: changed}
	admin("FILE_SAVE", save, "")
	admin("FILE_SAVE", save, "FILE_CHANGED")
	created := admin("FILE_CREATE", request{Path: adminPath, Name: ".env.stage", Content: changed}, "")
	if entry := created["entry"].(Entry); entry.Mode != "0600" {
		t.Fatalf("new dotenv permissions = %q, want 0600", entry.Mode)
	}
	admin("FILE_CREATE", request{Path: adminPath, Name: ".env.stage"}, "FILE_ALREADY_EXISTS")
	staged := path.Join(adminPath, ".env.stage")
	renamed := path.Join(adminPath, ".env.renamed")
	copied := path.Join(adminPath, "config", ".env.copy")
	moved := path.Join(adminPath, "config", ".env.moved")
	admin("FILE_RENAME", request{Path: staged, Destination: renamed}, "")
	admin("FILE_COPY", request{Path: env, Destination: copied}, "")
	admin("FILE_MOVE", request{Path: renamed, Destination: moved}, "")
	for _, name := range []string{env, copied, moved} {
		if got := admin("FILE_READ", request{Path: name}, ""); got["content"] != changed {
			t.Fatalf("unexpected content after mutation on %s", path.Base(name))
		}
	}
	admin("FILE_DELETE", request{Paths: []string{env, copied, moved}}, "")
	admin("FILE_STAT", request{Path: env}, "FILE_NOT_FOUND")

	for _, name := range []string{"identity.json", "mqtt.json", "agent.env", ".env.pem", "id_ed25519"} {
		admin("FILE_CREATE", request{Path: adminPath, Name: name}, forbidden)
	}
	admin("FILE_READ", request{Path: "proc/self/status"}, forbidden)
	admin("FILE_READ", request{Path: "root/.ssh/id_ed25519"}, forbidden)
	const keyFixture = "-----BEGIN OPENSSH PRIVATE KEY-----\nsynthetic fixture\n"
	admin("FILE_CREATE", request{Path: adminPath, Name: ".env.key-content", Content: keyFixture}, forbidden)
	writeFixture(t, filepath.Join(project, ".env.key-content"), []byte(keyFixture))
	keyPath := path.Join(adminPath, ".env.key-content")
	admin("FILE_READ", request{Path: keyPath}, forbidden)
	admin("FILE_COPY", request{Path: keyPath, Destination: copied}, forbidden)

	fd, err := unix.Open(project, unix.O_PATH|unix.O_DIRECTORY|unix.O_CLOEXEC, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer unix.Close(fd)
	fallback := fileScope{root: fd, rootPath: project, full: true, administrator: true, useOpenat: true}
	result, code := fallback.read(".env.local", "READ_WRITE", maxPreview, false)
	if code != "" || result.(map[string]any)["content"] != original {
		t.Fatalf("openat fallback rejected dotenv: %q", code)
	}
}
