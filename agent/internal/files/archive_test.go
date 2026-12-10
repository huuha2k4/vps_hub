package files

import (
	"archive/tar"
	"archive/zip"
	"context"
	"crypto/sha256"
	"encoding/json"
	"io"
	"math/rand/v2"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/unix"
)

func TestArchiveRoundTrip(t *testing.T) {
	root := fileFixture(t)
	ctx := context.Background()
	if err := os.MkdirAll(filepath.Join(root, "source", "nested"), 0700); err != nil {
		t.Fatal(err)
	}
	writeFixture(t, filepath.Join(root, "source", "empty"), nil)
	writeFixture(t, filepath.Join(root, "source", "nested", "data"), []byte(strings.Repeat("0123456789abcdef", 65536)))
	runFixture(t, ctx, "FILE_COPY", request{Root: "work", Path: "source/nested/data", Destination: "copied-data"}, "")
	for _, format := range []string{"zip", "tar", "tar.gz", "tgz"} {
		t.Run(format, func(t *testing.T) {
			file := "archive." + format
			out := "extracted-" + format
			in := request{Root: "work", Paths: []string{"source"}, Destination: file, Format: format}
			runFixture(t, ctx, "FILE_ARCHIVE_CREATE", in, "")
			runFixture(t, ctx, "FILE_ARCHIVE_CREATE", in, "FILE_ALREADY_EXISTS")
			unpack := request{Root: "work", Path: file, Destination: out}
			runFixture(t, ctx, "FILE_ARCHIVE_EXTRACT", unpack, "")
			runFixture(t, ctx, "FILE_ARCHIVE_EXTRACT", unpack, "FILE_ALREADY_EXISTS")
			for _, item := range []string{"empty", "nested/data"} {
				a, err := os.ReadFile(filepath.Join(root, "source", item))
				b, readError := os.ReadFile(filepath.Join(root, out, "source", item))
				if err != nil || readError != nil || string(a) != string(b) {
					t.Fatalf("archive changed or omitted %s", item)
				}
			}
		})
	}

	writeFixture(t, filepath.Join(root, "source", ".env"), []byte("FIXTURE=1\n"))
	runFixture(t, ctx, "FILE_ARCHIVE_CREATE", request{
		Root: "work", Paths: []string{"source"}, Destination: "blocked.tar", Format: "tar",
	}, forbidden)
	runFixture(t, ctx, "FILE_ARCHIVE_CREATE", request{
		Root: "read", Paths: []string{"source"}, Destination: "readonly.tar", Format: "tar",
	}, forbidden)
	prefix := strings.TrimPrefix(root, "/")
	runAdmin := func(action string, input request) {
		t.Helper()
		input.Root = "filesystem"
		body, err := json.Marshal(input)
		if err != nil {
			t.Fatal(err)
		}
		if _, code, diag := ExecuteDiagnosed(ctx, action, body, "", true); code != "" {
			t.Fatalf("%s returned %s (%+v)", action, code, diag)
		}
	}
	runAdmin("FILE_ARCHIVE_CREATE", request{
		Paths: []string{path.Join(prefix, "source")}, Destination: path.Join(prefix, "admin.zip"), Format: "zip",
	})
	runAdmin("FILE_ARCHIVE_EXTRACT", request{Path: path.Join(prefix, "admin.zip"), Destination: path.Join(prefix, "admin")})
	content, err := os.ReadFile(filepath.Join(root, "admin", "source", ".env"))
	if err != nil || string(content) != "FIXTURE=1\n" {
		t.Fatal("Administrator dotenv was omitted")
	}
	runFixture(t, ctx, "FILE_ARCHIVE_EXTRACT", request{Root: "work", Path: "admin.zip", Destination: "standard"}, "FILE_INVALID_ARCHIVE")
}

func TestRejectsUnsafeArchivesBeforePublication(t *testing.T) {
	root := fileFixture(t)
	ctx := context.Background()
	for _, name := range []string{"../escape", "/escape", "dir/../../escape", ".ssh/id_ed25519", "dir\\escape", "dir/identity.json"} {
		t.Run(name, func(t *testing.T) {
			file, err := os.Create(filepath.Join(root, "unsafe.zip"))
			if err != nil {
				t.Fatal(err)
			}
			archive := zip.NewWriter(file)
			entry, err := archive.Create(name)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := entry.Write([]byte("fixture")); err != nil {
				t.Fatal(err)
			}
			if err := archive.Close(); err != nil {
				t.Fatal(err)
			}
			file.Close()
			runFixture(t, ctx, "FILE_ARCHIVE_EXTRACT", request{Root: "work", Path: "unsafe.zip", Destination: "output"}, "FILE_INVALID_ARCHIVE")
		})
	}
	for _, kind := range []byte{tar.TypeSymlink, tar.TypeLink, tar.TypeFifo, tar.TypeChar, tar.TypeBlock} {
		t.Run("tar-"+strconv.Itoa(int(kind)), func(t *testing.T) {
			file, err := os.Create(filepath.Join(root, "unsafe.tar"))
			if err != nil {
				t.Fatal(err)
			}
			archive := tar.NewWriter(file)
			if err := archive.WriteHeader(&tar.Header{Name: "invalid", Typeflag: kind, Mode: 04755, Linkname: "/outside"}); err != nil {
				t.Fatal(err)
			}
			if err := archive.Close(); err != nil {
				t.Fatal(err)
			}
			file.Close()
			runFixture(t, ctx, "FILE_ARCHIVE_EXTRACT", request{Root: "work", Path: "unsafe.tar", Destination: "output"}, "FILE_INVALID_ARCHIVE")
		})
	}
	file, err := os.Create(filepath.Join(root, "bomb.zip"))
	if err != nil {
		t.Fatal(err)
	}
	archive := zip.NewWriter(file)
	for index := 0; index <= maxMutationEntries; index++ {
		if _, err := archive.Create("file-" + strconv.Itoa(index)); err != nil {
			t.Fatal(err)
		}
	}
	if err := archive.Close(); err != nil {
		t.Fatal(err)
	}
	file.Close()
	runFixture(t, ctx, "FILE_ARCHIVE_EXTRACT", request{Root: "work", Path: "bomb.zip", Destination: "output"}, "FILE_OPERATION_LIMIT")
	file, err = os.Create(filepath.Join(root, "ratio.zip"))
	if err != nil {
		t.Fatal(err)
	}
	archive = zip.NewWriter(file)
	entry, err := archive.Create("zeroes")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := entry.Write(make([]byte, 2*1024*1024)); err != nil {
		t.Fatal(err)
	}
	if err := archive.Close(); err != nil {
		t.Fatal(err)
	}
	file.Close()
	runFixture(t, ctx, "FILE_ARCHIVE_EXTRACT", request{Root: "work", Path: "ratio.zip", Destination: "output"}, "FILE_OPERATION_LIMIT")

	writeFixture(t, filepath.Join(root, "key.txt"), []byte("-----BEGIN OPENSSH PRIVATE KEY-----\nsynthetic fixture"))
	runFixture(t, ctx, "FILE_ARCHIVE_CREATE", request{Root: "work", Paths: []string{"key.txt"}, Destination: "output.zip", Format: "zip"}, forbidden)
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	runFixture(t, cancelled, "FILE_ARCHIVE_CREATE", request{Root: "work", Paths: []string{"key.txt"}, Destination: "cancelled.zip", Format: "zip"}, unavailable)
	for _, name := range []string{"output", "output.zip", "cancelled.zip", "escape"} {
		if _, err := os.Stat(filepath.Join(root, name)); !os.IsNotExist(err) {
			t.Fatalf("failed operation published %q: %v", name, err)
		}
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), stagePrefix) {
			t.Fatal("failed archive left staging data")
		}
	}
}

func BenchmarkArchiveZIP(b *testing.B) {
	root := fileFixture(b)
	const size = 10 * 1024 * 1024
	data := make([]byte, size)
	_, _ = rand.NewChaCha8([32]byte{1}).Read(data)
	writeFixture(b, filepath.Join(root, "source"), data)
	ctx := context.Background()
	create := request{Root: "work", Paths: []string{"source"}, Destination: "sample.zip", Format: "zip"}
	unpack := request{Root: "work", Path: "sample.zip", Destination: "unpacked"}
	b.Run("create", func(b *testing.B) {
		b.SetBytes(size)
		for b.Loop() {
			runFixture(b, ctx, "FILE_ARCHIVE_CREATE", create, "")
			b.StopTimer()
			if err := os.Remove(filepath.Join(root, create.Destination)); err != nil {
				b.Fatal(err)
			}
			b.StartTimer()
		}
	})
	runFixture(b, ctx, "FILE_ARCHIVE_CREATE", create, "")
	b.Run("extract", func(b *testing.B) {
		b.SetBytes(size)
		for b.Loop() {
			runFixture(b, ctx, "FILE_ARCHIVE_EXTRACT", unpack, "")
			b.StopTimer()
			if err := os.RemoveAll(filepath.Join(root, unpack.Destination)); err != nil {
				b.Fatal(err)
			}
			b.StartTimer()
		}
	})
}

func TestArchiveBudgetAboveLegacyLimit(t *testing.T) {
	root := fileFixture(t)
	ctx := context.Background()
	const size = 65 * 1024 * 1024
	name := filepath.Join(root, "large.bin")
	writeFixture(t, name, nil)
	if err := os.Truncate(name, size); err != nil {
		t.Fatal(err)
	}
	input := request{Root: "work", Paths: []string{"large.bin"}, Destination: "large.tar", Format: "tar"}
	t.Setenv("VPSHUB_ARCHIVE_MAX_MIB", "64")
	runFixture(t, ctx, "FILE_ARCHIVE_CREATE", input, "FILE_OPERATION_LIMIT")
	t.Setenv("VPSHUB_ARCHIVE_MAX_MIB", "128")
	runFixture(t, ctx, "FILE_ARCHIVE_CREATE", input, "")
	runFixture(t, ctx, "FILE_ARCHIVE_EXTRACT", request{Root: "work", Path: "large.tar", Destination: "unpacked"}, "")
	if stat, err := os.Stat(filepath.Join(root, "unpacked", "large.bin")); err != nil || stat.Size() != size {
		t.Fatal("large file failed the local archive round trip")
	}
}

func TestLargeArchiveSmoke(t *testing.T) {
	if os.Getenv("VPSHUB_ARCHIVE_LARGE_TEST") != "1" {
		t.Skip("opt-in local disk benchmark")
	}
	ctx := context.Background()
	for _, mib := range []int64{100, 500, 1024} {
		t.Run(strconv.FormatInt(mib, 10), func(t *testing.T) {
			root := fileFixture(t)
			var fs unix.Statfs_t
			if err := unix.Statfs(root, &fs); err != nil {
				t.Fatal(err)
			}
			if uint64(fs.Bsize)*fs.Bavail < uint64(3*mib+128)*1024*1024 {
				t.Skip("insufficient space for isolated large archive fixture")
			}
			name := filepath.Join(root, "source")
			writeFixture(t, name, []byte("fixture"))
			if err := os.Truncate(name, mib*1024*1024); err != nil {
				t.Fatal(err)
			}
			started := time.Now()
			runFixture(t, ctx, "FILE_ARCHIVE_CREATE", request{Root: "work", Paths: []string{"source"}, Destination: "fixture.tar", Format: "tar"}, "")
			packed := time.Now()
			runFixture(t, ctx, "FILE_ARCHIVE_EXTRACT", request{Root: "work", Path: "fixture.tar", Destination: "target"}, "")
			extracted := time.Now()
			hashFile := func(name string) string {
				t.Helper()
				file, err := os.Open(name)
				if err != nil {
					t.Fatal(err)
				}
				defer file.Close()
				hash := sha256.New()
				if _, err := io.Copy(hash, file); err != nil {
					t.Fatal(err)
				}
				return string(hash.Sum(nil))
			}
			if hashFile(name) != hashFile(filepath.Join(root, "target", "source")) {
				t.Fatal("archive round-trip checksum differs")
			}
			status, err := os.ReadFile("/proc/self/status")
			if err != nil {
				t.Fatal(err)
			}
			for _, line := range strings.Split(string(status), "\n") {
				if strings.HasPrefix(line, "VmHWM:") {
					t.Logf("%d MiB TAR create=%v extract=%v peak-process=%s", mib, packed.Sub(started), extracted.Sub(packed), strings.TrimSpace(line[6:]))
				}
			}
		})
	}
}
