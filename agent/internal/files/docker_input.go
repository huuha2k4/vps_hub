package files

import (
	"context"
	"io"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"

	"golang.org/x/sys/unix"
)

// DockerInput opens inputs under the same policy as File Manager.
type DockerInput struct {
	scope fileScope
	root  Root
}

func OpenDockerInput(id, statePath string, administrator bool) (*DockerInput, error) {
	policy, code := loadPolicy(new(Diagnostic), administrator)
	if code != "" {
		return nil, os.ErrPermission
	}
	for _, root := range policy.Roots {
		if root.ID != id {
			continue
		}
		protected, err := protectedPaths(statePath, administrator)
		if err != nil {
			return nil, err
		}
		// Enforce absolute protection even inside a configured workspace.
		source := &DockerInput{root: root, scope: fileScope{full: policy.FullFilesystem, administrator: administrator, protected: protected, diag: new(Diagnostic)}}
		fd, err := source.scope.openRoot(root.Path)
		if err != nil {
			return nil, err
		}
		source.scope.root = fd
		return source, nil
	}
	return nil, os.ErrPermission
}

func (d *DockerInput) Close() { _ = unix.Close(d.scope.root) }

func (d *DockerInput) check(relative string) (string, error) {
	if relative == "" && d.root.Path == "/" || d.scope.check(relative) != "" {
		return "", os.ErrPermission
	}
	absolute := path.Join(d.root.Path, relative)
	for _, set := range [][]string{protectedTrees, administratorProtectedTrees, d.scope.protected} {
		for _, tree := range set {
			if atOrBelow(absolute, tree) {
				return "", os.ErrPermission
			}
		}
	}
	system := d.scope
	system.full = true
	if system.check(strings.TrimPrefix(absolute, "/")) != "" {
		return "", os.ErrPermission
	}
	return absolute, nil
}

func (d *DockerInput) open(relative string) (*os.File, unix.Stat_t, error) {
	var stat unix.Stat_t
	if _, err := d.check(relative); err != nil {
		return nil, stat, err
	}
	fd, err := d.scope.open(d.scope.root, "", relative, unix.O_PATH, 0)
	if err != nil {
		return nil, stat, err
	}
	defer unix.Close(fd)
	if err := unix.Fstat(fd, &stat); err != nil {
		return nil, stat, err
	}
	if kind := stat.Mode & unix.S_IFMT; kind != unix.S_IFREG && kind != unix.S_IFDIR {
		return nil, stat, os.ErrPermission
	}
	handle, err := os.Open("/proc/self/fd/" + strconv.Itoa(fd))
	return handle, stat, err
}

func (d *DockerInput) Read(relative string, limit int64) ([]byte, error) {
	file, stat, err := d.open(relative)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	if stat.Mode&unix.S_IFMT != unix.S_IFREG || stat.Nlink != 1 || stat.Size > limit {
		return nil, os.ErrPermission
	}
	data, err := io.ReadAll(io.LimitReader(file, limit+1))
	if int64(len(data)) > limit {
		return nil, os.ErrPermission
	}
	return data, err
}

type dockerSnapshot struct {
	entries int
	size    int64
}

func (d *DockerInput) Snapshot(ctx context.Context, relative, destination string) error {
	return d.snapshot(ctx, relative, destination, new(dockerSnapshot), 0)
}

func (d *DockerInput) snapshot(ctx context.Context, relative, destination string, budget *dockerSnapshot, depth int) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	budget.entries++
	if budget.entries > 12000 || depth > 24 {
		return unix.EFBIG
	}
	f, stat, err := d.open(relative)
	if err != nil {
		return err
	}
	defer f.Close()
	switch stat.Mode & unix.S_IFMT {
	case unix.S_IFDIR:
		if err := os.Mkdir(destination, 0700); err != nil {
			return err
		}
		for {
			names, err := f.Readdirnames(100)
			for _, name := range names {
				if !safeName(name) || sensitive(name, true) || dotenvName(name) || name == "node_modules" || name == ".venv" {
					continue
				}
				child := path.Join(relative, name)
				if _, checkErr := d.check(child); checkErr != nil {
					continue
				}
				if err := d.snapshot(ctx, child, filepath.Join(destination, name), budget, depth+1); err != nil {
					return err
				}
			}
			if err == io.EOF {
				return nil
			}
			if err != nil {
				return err
			}
		}
	case unix.S_IFREG:
		if stat.Nlink != 1 || stat.Size < 0 || stat.Size > 256<<20 || budget.size+stat.Size > 512<<20 {
			return unix.EFBIG
		}
		budget.size += stat.Size
		out, err := os.OpenFile(destination, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600|os.FileMode(stat.Mode&0111))
		if err != nil {
			return err
		}
		_, copyErr := io.CopyN(out, f, stat.Size)
		closeErr := out.Close()
		if copyErr != nil {
			return copyErr
		}
		return closeErr
	}
	return os.ErrPermission
}

// DockerBind is limited to stable, root-owned application paths. Docker resolves
// the resulting path in the daemon's namespace after Agent has checked it.
func (d *DockerInput) DockerBind(relative string, readOnly bool) (string, error) {
	absolute, err := d.check(relative)
	if err != nil || (!readOnly && d.root.Mode != "READ_WRITE") ||
		!atOrBelow(absolute, "/srv") && !atOrBelow(absolute, "/opt") {
		return "", os.ErrPermission
	}
	for _, part := range strings.Split(relative, "/") {
		if dotenvName(part) {
			return "", os.ErrPermission
		}
	}
	if absolute == "/srv" || absolute == "/opt" {
		return "", os.ErrPermission
	}
	for current := absolute; current != "/"; current = path.Dir(current) {
		var stat unix.Stat_t
		if unix.Lstat(current, &stat) != nil || stat.Uid != 0 || stat.Mode&0022 != 0 ||
			(stat.Mode&unix.S_IFMT != unix.S_IFDIR && (current != absolute || stat.Mode&unix.S_IFMT != unix.S_IFREG || stat.Nlink != 1)) {
			return "", os.ErrPermission
		}
	}
	f, stat, err := d.open(relative)
	if err != nil {
		return "", err
	}
	defer f.Close()
	var current unix.Stat_t
	if unix.Lstat(absolute, &current) != nil || current.Ino != stat.Ino || current.Dev != stat.Dev {
		return "", os.ErrPermission
	}
	if !readOnly && unix.Faccessat(int(f.Fd()), "", unix.W_OK, unix.AT_EMPTY_PATH|unix.AT_EACCESS) != nil {
		return "", os.ErrPermission
	}
	if err := d.checkBindTree(relative, f, stat, new(int), 0); err != nil {
		return "", err
	}
	return absolute, nil
}

func (d *DockerInput) checkBindTree(relative string, f *os.File, stat unix.Stat_t, count *int, depth int) error {
	*count++
	if *count > 12000 || depth > 24 {
		return unix.EFBIG
	}
	if stat.Mode&unix.S_IFMT == unix.S_IFREG && stat.Nlink == 1 {
		return nil
	}
	if stat.Mode&unix.S_IFMT != unix.S_IFDIR {
		return os.ErrPermission
	}
	for {
		names, err := f.Readdirnames(100)
		for _, name := range names {
			child := path.Join(relative, name)
			if !safeName(name) || sensitive(name, true) || dotenvName(name) {
				return os.ErrPermission
			}
			handle, info, err := d.open(child)
			if err != nil {
				return err
			}
			err = d.checkBindTree(child, handle, info, count, depth+1)
			handle.Close()
			if err != nil {
				return err
			}
		}
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
	}
}
