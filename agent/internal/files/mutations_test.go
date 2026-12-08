package files

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/sys/unix"
)

func TestAdvancedFileMutations(t *testing.T) {
	root := fileFixture(t)
	ctx := context.Background()
	run := func(action string, input request, want string) any {
		input.Root = "work"
		return runFixture(t, ctx, action, input, want)
	}
	if err := os.MkdirAll(filepath.Join(root, "source", "nested"), 0700); err != nil {
		t.Fatal(err)
	}
	writeFixture(t, filepath.Join(root, "source", "nested", "note.txt"), []byte("old"))
	const note = "source/nested/note.txt"
	open := func() string { return run("FILE_EDIT", request{Path: note}, "").(map[string]any)["revision"].(string) }
	old := open()
	writeFixture(t, filepath.Join(root, note), []byte("external"))
	run("FILE_SAVE", request{Path: note, Revision: old, Content: "desired"}, "FILE_CHANGED")
	newRevision := open()
	run("FILE_SAVE", request{Path: note, Revision: newRevision, Content: strings.Repeat("a", maxEditBytes+1)}, "FILE_TOO_LARGE")
	run("FILE_SAVE", request{Path: note, Revision: newRevision, Content: "desired"}, "")
	data, err := os.ReadFile(filepath.Join(root, note))
	if err != nil || string(data) != "desired" {
		t.Fatalf("save did not publish complete content: %q %v", data, err)
	}
	run("FILE_SAVE", request{Path: note, Revision: newRevision, Content: "duplicate"}, "FILE_CHANGED")
	run("FILE_COPY", request{Path: "source", Destination: "source/nested/loop"}, invalid)
	run("FILE_DUPLICATE", request{Path: "source", Destination: "copy"}, "")
	run("FILE_COPY", request{Path: "source", Destination: "copy"}, "FILE_ALREADY_EXISTS")
	run("FILE_RENAME", request{Path: "copy/nested/note.txt", Destination: "copy/nested/renamed.txt"}, "")
	run("FILE_MOVE", request{Path: "copy/nested/renamed.txt", Destination: "source/moved.txt"}, "")
	run("FILE_COPY", request{Path: "source/moved.txt", Destination: "copy/nested/copied.txt"}, "")
	run("FILE_DELETE", request{Paths: []string{"copy", "copy/nested"}}, invalid)
	run("FILE_DELETE", request{Paths: []string{""}}, forbidden)
	writeFixture(t, filepath.Join(root, "source", ".env"), []byte("fixture"))
	run("FILE_DELETE", request{Paths: []string{"copy", "source"}}, forbidden)
	if _, err := os.Stat(filepath.Join(root, "copy/nested/copied.txt")); err != nil {
		t.Fatalf("preflight failure removed an unrelated file: %v", err)
	}
	run("FILE_DELETE", request{Paths: []string{"copy", "source/moved.txt"}}, "")
	for _, name := range []string{"copy", "source/moved.txt"} {
		if _, err := os.Stat(filepath.Join(root, name)); !os.IsNotExist(err) {
			t.Fatalf("%s still exists: %v", name, err)
		}
	}
	runFixture(t, ctx, "FILE_DELETE", request{Root: "read", Paths: []string{note}}, forbidden)
}

func TestMutationPreflightAndCleanup(t *testing.T) {
	root := fileFixture(t)
	ctx := context.Background()
	run := func(action string, input request, want string) {
		input.Root = "work"
		runFixture(t, ctx, action, input, want)
	}
	if err := os.Symlink(t.TempDir(), filepath.Join(root, "outside")); err != nil {
		t.Fatal(err)
	}
	run("FILE_COPY", request{Path: "outside", Destination: "copy"}, "FILE_UNSUPPORTED_TYPE")
	run("FILE_MOVE", request{Path: "outside", Destination: "copy"}, "FILE_UNSUPPORTED_TYPE")
	if err := os.Mkdir(filepath.Join(root, "large"), 0700); err != nil {
		t.Fatal(err)
	}
	for i := range maxMutationEntries {
		writeFixture(t, filepath.Join(root, "large", fmt.Sprint(i)), nil)
	}
	run("FILE_DELETE", request{Paths: []string{"large"}}, "FILE_OPERATION_LIMIT")
	run("FILE_COPY", request{Path: "large", Destination: "copy"}, "FILE_OPERATION_LIMIT")
	huge := filepath.Join(root, "huge")
	writeFixture(t, huge, nil)
	if err := os.Truncate(huge, maxCopyBytes+1); err != nil {
		t.Fatal(err)
	}
	run("FILE_COPY", request{Path: "huge", Destination: "copy"}, "FILE_OPERATION_LIMIT")
	writeFixture(t, filepath.Join(root, "key-with-unrelated-name"), []byte(strings.Repeat("x", 64*1024-12)+"-----BEGIN PRIVATE KEY-----"))
	run("FILE_COPY", request{Path: "key-with-unrelated-name", Destination: "copy"}, forbidden)
	entries, err := os.ReadDir(root)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), stagePrefix) || entry.Name() == "copy" {
			t.Fatalf("failed copy left staging data: %s", entry.Name())
		}
	}
}

func TestMutationsUseOpenatFallback(t *testing.T) {
	root := fileFixture(t)
	scope := fileScope{rootPath: root, useOpenat: true}
	fd, err := unix.Open(root, unix.O_PATH|unix.O_DIRECTORY|unix.O_CLOEXEC, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer unix.Close(fd)
	scope.root = fd
	writeFixture(t, filepath.Join(root, "a"), []byte("fallback"))
	for _, action := range []string{"FILE_COPY", "FILE_DELETE"} {
		if _, code := scope.mutate(context.Background(), action, request{Path: "a", Destination: "b", Paths: []string{"a", "b"}}); code != "" {
			t.Fatalf("%s under openat fallback: %s", action, code)
		}
	}
}
