package files

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"

	"golang.org/x/sys/unix"
)

func TestListSortsAllEntriesBeforePaging(t *testing.T) {
	root := fileFixture(t)
	folders := []string{".Folder2", ".folder10", "Alpha", "folder2", "Folder10", "zeta"}
	files := []string{".file2", ".File10", "Aa.txt", "Alias", "note2.txt", "Note10.txt"}
	for _, name := range folders {
		if err := os.Mkdir(filepath.Join(root, name), 0700); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range files {
		if name == "Alias" {
			if err := os.Symlink("Alpha", filepath.Join(root, name)); err != nil {
				t.Fatal(err)
			}
			continue
		}
		writeFixture(t, filepath.Join(root, name), nil)
	}
	check := func(direction string, hidden bool, want []string, limit int) {
		t.Helper()
		var names []string
		// Include a page beyond the end and use a page size that straddles the group boundary.
		for page := 1; page <= (len(want)+limit-1)/limit+1; page++ {
			data := runFixture(t, context.Background(), "FILE_LIST", request{
				Root: "work", Sort: direction, Hidden: hidden, Page: page, Limit: limit,
			}, "").(map[string]any)
			if data["total"] != len(want) {
				t.Fatalf("wrong total for %q: %v", direction, data["total"])
			}
			for _, entry := range data["entries"].([]Entry) {
				names = append(names, entry.Name)
			}
		}
		if !slices.Equal(names, want) {
			t.Fatalf("order %q: got %q, want %q", direction, names, want)
		}
	}
	check("", false, append(slices.Clone(folders[2:]), files[2:]...), 3)
	check("asc", true, append(slices.Clone(folders), files...), 4)
	slices.Reverse(folders)
	slices.Reverse(files)
	check("desc", true, append(slices.Clone(folders), files...), 4)
}

func TestCompareNaturalHandlesLongAndPaddedNumbers(t *testing.T) {
	if compareNatural("folder99999999999999999999999", "folder100000000000000000000000") >= 0 {
		t.Fatal("digit runs must be compared without integer overflow")
	}
	if compareNatural("file0002part3", "file2part10") >= 0 || compareNatural("file0002", "file2") != 0 {
		t.Fatal("numeric padding must not change the numeric value")
	}
}

func writeFixture(t testing.TB, name string, data []byte) {
	t.Helper()
	if err := os.WriteFile(name, data, 0600); err != nil {
		t.Fatal(err)
	}
}

func fileFixture(t testing.TB) string {
	t.Helper()
	if os.Geteuid() != 0 {
		t.Skip("policy fixture requires root-owned config")
	}
	root := t.TempDir()
	name := filepath.Join(t.TempDir(), "policy.json")
	config, err := json.Marshal(policy{Roots: []Root{{"work", "READ_WRITE", root}, {"read", "READ_ONLY", root}}})
	if err != nil {
		t.Fatal(err)
	}
	writeFixture(t, name, config)
	t.Setenv("VPSHUB_FILE_ROOTS_FILE", name)
	return root
}

func runFixture(t testing.TB, ctx context.Context, action string, input request, want string) any {
	t.Helper()
	data, err := json.Marshal(input)
	if err != nil {
		t.Fatal(err)
	}
	result, code := Execute(ctx, action, data, "")
	if code != want {
		t.Fatalf("%s returned %q, want %q", action, code, want)
	}
	return result
}

func TestFileOperations(t *testing.T) {
	root := fileFixture(t)
	ctx := context.Background()
	writeFixture(t, filepath.Join(root, "main.go"), []byte("package main\n"))
	writeFixture(t, filepath.Join(root, ".hidden"), nil)
	writeFixture(t, filepath.Join(root, ".env"), []byte("redacted"))
	writeFixture(t, filepath.Join(root, "binary"), []byte{0, 255})
	writeFixture(t, filepath.Join(root, "large"), bytes.Repeat([]byte{' '}, maxPreview+1))
	if err := unix.Mkfifo(filepath.Join(root, "fifo"), 0600); err != nil {
		t.Fatal(err)
	}
	outside := filepath.Join(t.TempDir(), "outside")
	writeFixture(t, outside, []byte("outside fixture"))
	if err := os.Symlink(outside, filepath.Join(root, "link")); err != nil {
		t.Fatal(err)
	}
	if err := os.Link(outside, filepath.Join(root, "hard")); err != nil {
		t.Fatal(err)
	}
	list := runFixture(t, ctx, "FILE_LIST", request{Root: "work", Hidden: true, Limit: 1, Sort: "desc"}, "").(map[string]any)
	if entries := list["entries"].([]Entry); len(entries) != 1 || entries[0].Name != "main.go" || list["total"] != 7 {
		t.Fatalf("unexpected listing: %#v", list)
	}
	runFixture(t, ctx, "FILE_LIST", request{Root: "work", Search: "MAIN"}, "")
	read := runFixture(t, ctx, "FILE_READ", request{Root: "work", Path: "main.go"}, "").(map[string]any)
	if read["content"] != "package main\n" {
		t.Fatal("incorrect preview")
	}
	for name, code := range map[string]string{
		"../outside": invalid, "/absolute": invalid, ".env": forbidden, "fifo": "FILE_UNSUPPORTED_TYPE",
		"link": "FILE_UNSUPPORTED_TYPE", "hard": forbidden, "large": "FILE_TOO_LARGE", "binary": "FILE_BINARY", "missing": "FILE_NOT_FOUND",
	} {
		runFixture(t, ctx, "FILE_READ", request{Root: "work", Path: name}, code)
	}
	runFixture(t, ctx, "DIRECTORY_CREATE", request{Root: "read", Name: "denied"}, forbidden)
	runFixture(t, ctx, "DIRECTORY_CREATE", request{Root: "work", Name: "new"}, "")
	runFixture(t, ctx, "FILE_CREATE", request{Root: "work", Path: "new", Name: "note", Content: "first"}, "")
	runFixture(t, ctx, "FILE_CREATE", request{Root: "work", Path: "new", Name: "note", Content: "second"}, "FILE_ALREADY_EXISTS")
	if saved, err := os.ReadFile(filepath.Join(root, "new", "note")); err != nil || string(saved) != "first" {
		t.Fatalf("creation changed existing file: %q %v", saved, err)
	}
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	runFixture(t, cancelled, "FILE_CREATE", request{Root: "work", Name: "interrupted"}, unavailable)
	if _, err := os.Stat(filepath.Join(root, "interrupted")); !os.IsNotExist(err) {
		t.Fatalf("cancelled create published a name: %v", err)
	}
}

func TestPreviewRemainsConfinedDuringConcurrentChanges(t *testing.T) {
	root := fileFixture(t)
	outside := filepath.Join(t.TempDir(), "file")
	writeFixture(t, outside, []byte("outside"))
	target := filepath.Join(root, "entry")
	writeFixture(t, target, []byte("inside"))
	stop := make(chan struct{})
	var work sync.WaitGroup
	work.Add(1)
	go func() {
		defer work.Done()
		for {
			select {
			case <-stop:
				return
			default:
				staging := filepath.Join(root, "next")
				if os.Symlink(outside, staging) == nil {
					_ = os.Rename(staging, target)
				}
				if os.WriteFile(staging, []byte("inside"), 0600) == nil {
					_ = os.Rename(staging, target)
				}
			}
		}
	}()
	defer func() { close(stop); work.Wait() }()
	for range 300 {
		got, code := Execute(context.Background(), "FILE_READ", []byte(`{"root":"work","path":"entry"}`), "")
		if code == "" && got.(map[string]any)["content"] != "inside" {
			t.Fatal("preview read data outside the allowlisted root")
		}
	}
}

func BenchmarkFileList(b *testing.B) {
	for _, count := range []int{100, 1000, 10_000} {
		b.Run(fmt.Sprint(count), func(b *testing.B) {
			root := fileFixture(b)
			for i := range count {
				writeFixture(b, filepath.Join(root, fmt.Sprintf("entry-%05d", i)), nil)
			}
			b.ReportAllocs()
			b.ResetTimer()
			for range b.N {
				runFixture(b, context.Background(), "FILE_LIST", request{Root: "work"}, "")
			}
			b.StopTimer()
			if raw, err := os.ReadFile("/proc/self/status"); err == nil {
				for _, line := range strings.Split(string(raw), "\n") {
					if fields := strings.Fields(line); len(fields) == 3 && fields[0] == "VmHWM:" {
						peak, _ := strconv.ParseFloat(fields[1], 64)
						b.ReportMetric(peak, "peak-RSS-KiB")
						break
					}
				}
			}
		})
	}
}

func BenchmarkFileRead(b *testing.B) {
	for _, size := range []int{1024, 64 * 1024, 256 * 1024} {
		b.Run(fmt.Sprint(size/1024)+"KiB", func(b *testing.B) {
			root := fileFixture(b)
			writeFixture(b, filepath.Join(root, "file"), bytes.Repeat([]byte{'a'}, size))
			b.SetBytes(int64(size))
			b.ReportAllocs()
			b.ResetTimer()
			for range b.N {
				runFixture(b, context.Background(), "FILE_READ", request{Root: "work", Path: "file"}, "")
			}
		})
	}
}
