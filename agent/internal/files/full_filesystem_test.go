package files

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/sys/unix"
)

func TestAdministratorProfileIsLocalAndPreservesProtectedPaths(t *testing.T) {
	scope := fileScope{full: true, administrator: true, rootPath: "/"}
	for _, name := range []string{"", "proc/1/status", "dev/null", "run/systemd", "etc/vpshub-agent/agent.env",
		"var/lib/vpshub-agent/identity.json", "etc/systemd/system/vpshub-agent.service",
		"usr/local/bin/vpshub-agent", "root/.ssh", "etc/shadow", "etc/ssl/private/key", "root/.bash_history"} {
		if code := scope.mutationPath(name); code != forbidden {
			t.Fatalf("protected path %q accepted: %q", name, code)
		}
	}
	for _, name := range []string{"etc/nginx/sites-available/demo", "var/www/app/index.html", "home/operator/project", "root/project"} {
		if code := scope.mutationPath(name); code != "" {
			t.Fatalf("ordinary path %q rejected: %q", name, code)
		}
	}
	data := []byte(`{"administrator":true}`)
	if _, code, _ := ExecuteDiagnosed(context.Background(), "FILE_ROOTS", data, "", false); code != "INVALID_PAYLOAD" {
		t.Fatalf("task payload accepted privilege marker: %q", code)
	}
}

func TestAdministratorEditsFileOwnedByAnotherUser(t *testing.T) {
	if os.Geteuid() != 0 {
		t.Skip("requires root to exercise ownership preservation")
	}
	root := t.TempDir()
	name := filepath.Join(root, "sample.txt")
	writeFixture(t, name, []byte("before\n"))
	if err := os.Chown(root, 65534, 65534); err != nil {
		t.Fatal(err)
	}
	if err := os.Chown(name, 65534, 65534); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	open := func(action string, input request) any {
		t.Helper()
		input.Root = "filesystem"
		bytes, err := json.Marshal(input)
		if err != nil {
			t.Fatal(err)
		}
		out, code, diagnostic := ExecuteDiagnosed(ctx, action, bytes, "", true)
		if code != "" {
			t.Fatalf("%s: %s (%s: %s)", action, code, diagnostic.Stage, diagnostic.Cause)
		}
		return out
	}
	relative := strings.TrimPrefix(name, "/")
	opened := open("FILE_EDIT", request{Path: relative}).(map[string]any)
	if !opened["entry"].(Entry).Writable {
		t.Fatal("Administrator cannot edit file owned by another user")
	}
	open("FILE_SAVE", request{Path: relative, Content: "after\n", Revision: opened["revision"].(string)})
	var st unix.Stat_t
	if err := unix.Stat(name, &st); err != nil || st.Uid != 65534 || st.Gid != 65534 || st.Mode&0777 != 0600 {
		t.Fatalf("save changed original owner, group or permissions: %+v, %v", st, err)
	}
}

func TestRootLookupDoesNotRequireMountInfo(t *testing.T) {
	fd, err := unix.Open("/", unix.O_PATH|unix.O_DIRECTORY|unix.O_CLOEXEC, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer unix.Close(fd)
	for _, fallback := range []bool{false, true} {
		scope := fileScope{full: true, root: fd, rootPath: "/", useOpenat: fallback, mountErr: syscallStage{"mountinfo_open", unix.EACCES}}
		result, code := scope.list(context.Background(), request{Limit: 1, Search: "usr"}, "READ_WRITE")
		if code != "" || result.(map[string]any)["directory"].(Entry).Path != "" {
			t.Fatalf("root directory depends on mountinfo: %v", code)
		}
	}
}

func TestOpenatFallbackRejectsSymlinkAndMovedDirectory(t *testing.T) {
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, "inside"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("inside", filepath.Join(root, "link")); err != nil {
		t.Fatal(err)
	}
	fd, err := unix.Open(root, unix.O_PATH|unix.O_DIRECTORY|unix.O_CLOEXEC, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer unix.Close(fd)
	scope := fileScope{root: fd, rootPath: root, useOpenat: true}
	if _, err := scope.open(fd, "", "link", unix.O_RDONLY|unix.O_DIRECTORY, 0); err == nil {
		t.Fatal("the fallback followed a symlink")
	}
	child, err := scope.open(fd, "", "inside", unix.O_PATH|unix.O_DIRECTORY, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer unix.Close(child)
	if err := os.Rename(filepath.Join(root, "inside"), filepath.Join(root, "other")); err != nil {
		t.Fatal(err)
	}
	if _, err := scope.open(child, "inside", ".", unix.O_RDONLY|unix.O_DIRECTORY, 0); !errors.Is(err, unix.EXDEV) {
		t.Fatalf("expected moved directory to be rejected: %v", err)
	}
}

func TestFullFilesystemOptIn(t *testing.T) {
	workspace := fileFixture(t)
	config := os.Getenv("VPSHUB_FILE_ROOTS_FILE")
	ctx := context.Background()
	runFixture(t, ctx, "FILE_LIST", request{Root: "filesystem"}, forbidden)
	writeFixture(t, config, []byte("{\"roots\":[{\"id\":\"filesystem\",\"mode\":\"READ_WRITE\",\"path\":\"/\"}]}"))
	runFixture(t, ctx, "FILE_ROOTS", request{}, unavailable)
	writeFixture(t, config, []byte("{\"fullFilesystem\":true}"))
	roots := runFixture(t, ctx, "FILE_ROOTS", request{}, "").(map[string]any)["roots"].([]map[string]string)
	if len(roots) != 1 || roots[0]["id"] != "filesystem" || roots[0]["mode"] != "READ_WRITE" {
		t.Fatalf("unexpected roots: %v", roots)
	}
	runFixture(t, ctx, "FILE_LIST", request{Root: "work"}, forbidden)

	root := runFixture(t, ctx, "FILE_LIST", request{Root: "filesystem", Limit: 50, Hidden: true}, "").(map[string]any)
	for _, entry := range root["entries"].([]Entry) {
		switch entry.Name {
		case "etc", "proc", "sys", "dev", "root", "run":
			t.Fatalf("protected entry appeared: %q", entry.Name)
		}
	}
	for _, candidate := range []string{"etc/passwd", "etc/ssh", "proc/self", "sys/kernel", "dev/null", "run/user", "var/lib/vpshub-agent", "home/demo/.ssh"} {
		for _, action := range []string{"FILE_LIST", "FILE_STAT", "FILE_READ", "DIRECTORY_CREATE"} {
			runFixture(t, ctx, action, request{Root: "filesystem", Path: candidate, Name: "probe"}, forbidden)
		}
	}

	relative := strings.TrimPrefix(workspace, "/")
	runFixture(t, ctx, "DIRECTORY_CREATE", request{Root: "filesystem", Path: relative, Name: "new"}, "")
	runFixture(t, ctx, "FILE_CREATE", request{Root: "filesystem", Path: relative + "/new", Name: "note", Content: "example"}, "")
	runFixture(t, ctx, "FILE_CREATE", request{Root: "filesystem", Path: relative + "/new", Name: "note"}, "FILE_ALREADY_EXISTS")
	result := runFixture(t, ctx, "FILE_READ", request{Root: "filesystem", Path: relative + "/new/note"}, "").(map[string]any)
	if result["content"] != "example" {
		t.Fatal("full filesystem preview returned unexpected content")
	}
	writeFixture(t, filepath.Join(workspace, "example.txt"), []byte("-----BEGIN OPENSSH PRIVATE KEY-----\nsynthetic fixture"))
	runFixture(t, ctx, "FILE_READ", request{Root: "filesystem", Path: relative + "/example.txt"}, forbidden)
	writeFixture(t, filepath.Join(workspace, "custom-state"), []byte("synthetic state"))
	input, err := json.Marshal(request{Root: "filesystem", Path: relative + "/custom-state"})
	if err != nil {
		t.Fatal(err)
	}
	if _, code := Execute(ctx, "FILE_READ", input, filepath.Join(workspace, "custom-state")); code != forbidden {
		t.Fatalf("custom identity was not protected: %q", code)
	}
	if err := os.Symlink("/etc", filepath.Join(workspace, "link")); err != nil {
		t.Fatal(err)
	}
	runFixture(t, ctx, "FILE_STAT", request{Root: "filesystem", Path: relative + "/link"}, "")
	input, err = json.Marshal(request{Root: "filesystem", Path: relative + "/link/debian_version"})
	if err != nil {
		t.Fatal(err)
	}
	if _, code := Execute(ctx, "FILE_READ", input, ""); code != forbidden && code != "FILE_NOT_DIRECTORY" {
		t.Fatalf("symlink did not stop traversal: %q", code)
	}
}

func TestFilesystemMountPolicy(t *testing.T) {
	info := strings.Join([]string{
		"1 0 1:1 / / ro - ext4 /dev/root rw",
		"2 1 1:1 /srv/data /srv/data rw - ext4 /dev/root rw",
		"3 1 1:1 /etc /srv/alias rw - ext4 /dev/root rw",
		"4 1 8:1 / /mnt/data rw - xfs /dev/other rw",
		"5 1 0:5 / /mnt/system rw - proc proc rw",
		"6 1 8:2 / /mnt/cache rw - ext4 /dev/cache rw",
		"7 1 8:2 / /mnt/duplicate rw - ext4 /dev/cache rw",
	}, "\n")
	mounts, devices, err := mountTable(strings.NewReader(info))
	if err != nil {
		t.Fatal(err)
	}
	scope := fileScope{full: true, mounts: mounts, devices: devices}
	for _, item := range []struct {
		mount   uint64
		name    string
		allowed bool
	}{
		{2, "/srv/data", true}, {3, "/srv/alias", false}, {4, "/mnt/data", true}, {5, "/mnt/system", false},
		{6, "/mnt/cache", false}, {7, "/mnt/duplicate", false}, {4, "/elsewhere", false}, {8, "/unseen", false},
	} {
		if got := scope.permitsMount(1, item.mount, item.name); got != item.allowed {
			t.Errorf("permitsMount(%s) = %v", item.name, got)
		}
	}
}

func TestUnprivilegedFilesystemMount(t *testing.T) {
	mount := os.Getenv("VPSHUB_FILES_TEST_MOUNT")
	if mount == "" || os.Geteuid() == 0 {
		t.Skip("run as the unprivileged user of the dedicated Linux mount fixture")
	}
	ctx := context.Background()
	relative := strings.TrimPrefix(mount, "/")
	runFixture(t, ctx, "FILE_LIST", request{Root: "filesystem", Path: relative}, "")
	runFixture(t, ctx, "FILE_CREATE", request{Root: "filesystem", Path: relative, Name: "new", Content: "sample"}, "")
	runFixture(t, ctx, "DIRECTORY_CREATE", request{Root: "filesystem", Path: relative, Name: "sub"}, "")
	runFixture(t, ctx, "FILE_READ", request{Root: "filesystem", Path: relative + "/new"}, "")
	runFixture(t, ctx, "FILE_READ", request{Root: "filesystem", Path: relative + "/private"}, forbidden)
	runFixture(t, ctx, "FILE_CREATE", request{Root: "filesystem", Path: relative + "/readonly", Name: "blocked"}, forbidden)
}
