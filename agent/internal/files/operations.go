package files

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/sys/unix"
)

const confined = unix.RESOLVE_BENEATH | unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_MAGICLINKS | unix.RESOLVE_NO_XDEV

type Entry struct {
	Name       string `json:"name"`
	Path       string `json:"path"`
	Type       string `json:"type"`
	Size       int64  `json:"size"`
	ModifiedAt string `json:"modifiedAt"`
	Mode       string `json:"mode"`
	Owner      string `json:"owner"`
	Group      string `json:"group"`
	Hidden     bool   `json:"hidden"`
	Readable   bool   `json:"readable"`
	Writable   bool   `json:"writable"`
}

func errorCode(err error) string {
	switch {
	case errors.Is(err, unix.ENOENT):
		return "FILE_NOT_FOUND"
	case errors.Is(err, unix.EEXIST):
		return "FILE_ALREADY_EXISTS"
	case errors.Is(err, unix.ENOTDIR):
		return "FILE_NOT_DIRECTORY"
	case errors.Is(err, unix.EACCES), errors.Is(err, unix.EPERM), errors.Is(err, unix.EROFS), errors.Is(err, unix.ELOOP), errors.Is(err, unix.EXDEV):
		return forbidden
	default:
		return unavailable
	}
}

func open(root int, relative string, flags uint64, mode uint64) (int, error) {
	if relative == "" {
		relative = "."
	}
	return unix.Openat2(root, relative, &unix.OpenHow{Flags: flags | unix.O_CLOEXEC, Mode: mode, Resolve: confined})
}

func metadata(fd int, value string, mode string, stat *unix.Stat_t) Entry {
	typeName := "special"
	switch stat.Mode & unix.S_IFMT {
	case unix.S_IFREG:
		typeName = "file"
	case unix.S_IFDIR:
		typeName = "directory"
	case unix.S_IFLNK:
		typeName = "symlink"
	}
	regular := typeName == "file" && stat.Nlink == 1
	directory := typeName == "directory"
	readAccess, writeAccess := uint32(unix.R_OK), uint32(unix.W_OK)
	if directory {
		readAccess |= unix.X_OK
		writeAccess |= unix.X_OK
	}
	name := path.Base(value)
	return Entry{Name: name, Path: value, Type: typeName, Size: max(0, stat.Size),
		ModifiedAt: time.Unix(stat.Mtim.Sec, stat.Mtim.Nsec).UTC().Format(time.RFC3339), Mode: fmt.Sprintf("%04o", stat.Mode&07777),
		Owner: strconv.FormatUint(uint64(stat.Uid), 10), Group: strconv.FormatUint(uint64(stat.Gid), 10), Hidden: value != "" && strings.HasPrefix(name, "."),
		Readable: (regular || directory) && unix.Faccessat(fd, "", readAccess, unix.AT_EMPTY_PATH|unix.AT_EACCESS) == nil,
		Writable: (regular || directory) && mode == "READ_WRITE" && unix.Faccessat(fd, "", writeAccess, unix.AT_EMPTY_PATH|unix.AT_EACCESS) == nil}
}

func (scope *fileScope) statEntry(parent int, base, filename, relative, mode string) (Entry, error) {
	fd, err := scope.open(parent, base, filename, unix.O_PATH|unix.O_NOFOLLOW, 0)
	if err != nil {
		return Entry{}, err
	}
	defer unix.Close(fd)
	var stat unix.Stat_t
	if err := unix.Fstat(fd, &stat); err != nil {
		return Entry{}, syscallStage{"entry_stat", err}
	}
	return metadata(fd, relative, mode, &stat), nil
}

func (scope *fileScope) syscallFailure(stage string, err error) string {
	scope.diag.note(stage, err)
	return errorCode(err)
}

func (scope *fileScope) list(ctx context.Context, input request, mode string) (any, string) {
	if input.Page == 0 {
		input.Page = 1
	}
	if input.Limit == 0 {
		input.Limit = 30
	}
	if input.Page < 1 || input.Page > 1000 || input.Limit < 1 || input.Limit > 50 || len(input.Search) > 100 ||
		(input.Sort != "" && input.Sort != "asc" && input.Sort != "desc") {
		return nil, invalid
	}
	fd, err := scope.open(scope.root, "", input.Path, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW, 0)
	if err != nil {
		return nil, scope.syscallFailure("directory_open", err)
	}
	file := os.NewFile(uintptr(fd), "directory")
	defer file.Close()
	var names []string
	seen := 0
	search := strings.ToLower(input.Search)
	for {
		if ctx.Err() != nil {
			scope.diag.note("directory_scan", ctx.Err())
			return nil, unavailable
		}
		batch, err := file.Readdirnames(256)
		seen += len(batch)
		if seen > maxDirectoryEntries {
			return nil, "FILE_DIRECTORY_TOO_LARGE"
		}
		for _, name := range batch {
			if safeName(name) && scope.check(path.Join(input.Path, name)) == "" && (input.Hidden || !strings.HasPrefix(name, ".")) && strings.Contains(strings.ToLower(name), search) {
				names = append(names, name)
			}
		}
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, scope.syscallFailure("directory_scan", err)
		}
	}
	sort.Strings(names)
	if input.Sort == "desc" {
		sort.Sort(sort.Reverse(sort.StringSlice(names)))
	}
	start := min((input.Page-1)*input.Limit, len(names))
	entries := make([]Entry, 0, input.Limit)
	for _, name := range names[start:min(start+input.Limit, len(names))] {
		if entry, err := scope.statEntry(fd, input.Path, name, path.Join(input.Path, name), mode); err == nil {
			entries = append(entries, entry)
		}
	}
	var stat unix.Stat_t
	if err := unix.Fstat(fd, &stat); err != nil {
		return nil, scope.syscallFailure("directory_stat", err)
	}
	return map[string]any{"entries": entries, "total": len(names), "directory": metadata(fd, input.Path, mode, &stat)}, ""
}

func (scope *fileScope) read(relative, mode string, limit int) (any, string) {
	if relative == "" {
		return nil, invalid
	}
	fd, err := scope.open(scope.root, "", relative, unix.O_PATH|unix.O_NOFOLLOW, 0)
	if err != nil {
		return nil, scope.syscallFailure("preview_open", err)
	}
	defer unix.Close(fd)
	var before, after unix.Stat_t
	if err := unix.Fstat(fd, &before); err != nil {
		return nil, scope.syscallFailure("preview_stat", err)
	}
	if before.Mode&unix.S_IFMT != unix.S_IFREG {
		return nil, "FILE_UNSUPPORTED_TYPE"
	}
	if before.Nlink != 1 {
		return nil, forbidden
	}
	if before.Size > int64(limit) {
		return nil, "FILE_TOO_LARGE"
	}
	// Reopen the already pinned regular inode, so a newer entry cannot redirect the read.
	file, err := os.Open("/proc/self/fd/" + strconv.Itoa(fd))
	if err != nil {
		return nil, scope.syscallFailure("preview_reopen", err)
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, int64(limit)+1))
	if err != nil {
		return nil, scope.syscallFailure("preview_read", err)
	}
	if len(data) > limit {
		return nil, "FILE_TOO_LARGE"
	}
	if unix.Fstat(fd, &after) != nil || after.Size != before.Size || after.Mtim != before.Mtim || after.Ctim != before.Ctim {
		return nil, "FILE_CHANGED"
	}
	if !utf8.Valid(data) || bytes.IndexFunc(data, func(r rune) bool { return (r < 32 && r != '\t' && r != '\n' && r != '\r') || r == 127 }) >= 0 {
		return nil, "FILE_BINARY"
	}
	if scope.full && privateKeyContent(data) {
		return nil, forbidden
	}
	return map[string]any{"entry": metadata(fd, relative, mode, &after), "content": string(data)}, ""
}

func (scope *fileScope) create(ctx context.Context, action string, input request, mode string) (any, string) {
	if mode != "READ_WRITE" || sensitive(input.Name) {
		return nil, forbidden
	}
	if !safeName(input.Name) || len(input.Content) > 2048 || !utf8.ValidString(input.Content) || strings.ContainsRune(input.Content, 0) {
		return nil, invalid
	}
	if code := scope.check(path.Join(input.Path, input.Name)); code != "" {
		return nil, code
	}
	parent, err := scope.open(scope.root, "", input.Path, unix.O_PATH|unix.O_DIRECTORY|unix.O_NOFOLLOW, 0)
	if err != nil {
		return nil, scope.syscallFailure("create_parent_open", err)
	}
	defer unix.Close(parent)
	if ctx.Err() != nil {
		return nil, unavailable
	}
	if scope.useOpenat {
		if err := verifyDescriptorPath(parent, path.Join(scope.rootPath, input.Path)); err != nil {
			return nil, scope.syscallFailure("create_parent_verify", err)
		}
	}
	if action == "DIRECTORY_CREATE" {
		if err = unix.Mkdirat(parent, input.Name, 0750); err != nil {
			return nil, scope.syscallFailure("directory_create", err)
		}
	} else {
		var existing unix.Stat_t
		if err = unix.Fstatat(parent, input.Name, &existing, unix.AT_SYMLINK_NOFOLLOW); err == nil {
			return nil, "FILE_ALREADY_EXISTS"
		}
		if !errors.Is(err, unix.ENOENT) {
			return nil, scope.syscallFailure("create_name_check", err)
		}
		fd, err := scope.open(parent, input.Path, ".", unix.O_TMPFILE|unix.O_WRONLY, 0640)
		if err != nil {
			return nil, scope.syscallFailure("create_temp_open", err)
		}
		file := os.NewFile(uintptr(fd), "new-file")
		defer file.Close()
		if _, err := file.WriteString(input.Content); err != nil {
			return nil, scope.syscallFailure("create_temp_write", err)
		}
		if err := file.Sync(); err != nil {
			return nil, scope.syscallFailure("create_temp_sync", err)
		}
		if ctx.Err() != nil {
			return nil, unavailable
		}
		if scope.useOpenat {
			if err := verifyDescriptorPath(parent, path.Join(scope.rootPath, input.Path)); err != nil {
				return nil, scope.syscallFailure("create_parent_verify", err)
			}
		}
		// A single link publishes the complete file and fails atomically when the name exists.
		if err := unix.Linkat(unix.AT_FDCWD, "/proc/self/fd/"+strconv.Itoa(fd), parent, input.Name, unix.AT_SYMLINK_FOLLOW); err != nil {
			return nil, scope.syscallFailure("create_link", err)
		}
	}
	entry, err := scope.statEntry(parent, input.Path, input.Name, path.Join(input.Path, input.Name), mode)
	if err != nil {
		scope.diag.note("create_result_stat", err)
		return nil, "FILE_CHANGED"
	}
	return map[string]any{"entry": entry}, ""
}

func Execute(ctx context.Context, action string, data []byte, statePath string) (any, string) {
	return execute(ctx, action, data, statePath, nil)
}

func ExecuteDiagnosed(ctx context.Context, action string, data []byte, statePath string) (any, string, Diagnostic) {
	var diagnostic Diagnostic
	result, code := execute(ctx, action, data, statePath, &diagnostic)
	return result, code, diagnostic
}

func execute(ctx context.Context, action string, data []byte, statePath string, diagnostic *Diagnostic) (any, string) {
	var input request
	data = bytes.TrimSpace(data)
	if len(data) > 16*1024 || len(data) == 0 || data[0] != '{' || !decode(data, &input) {
		return nil, "INVALID_PAYLOAD"
	}
	if code := safePath(input.Path); code != "" {
		return nil, code
	}
	policy, code := loadPolicy(diagnostic)
	if code != "" {
		return nil, code
	}
	if action == "FILE_ROOTS" {
		roots := make([]map[string]string, 0, len(policy.Roots))
		for _, root := range policy.Roots {
			roots = append(roots, map[string]string{"id": root.ID, "mode": root.Mode})
		}
		return map[string]any{"roots": roots}, ""
	}
	for _, root := range policy.Roots {
		if root.ID != input.Root {
			continue
		}
		scope := fileScope{full: policy.FullFilesystem, diag: diagnostic}
		if scope.full {
			var err error
			scope.protected, err = protectedPaths(statePath)
			if err != nil {
				diagnostic.note("protected_path_resolution", err)
				return nil, unavailable
			}
			if code := scope.check(input.Path); code != "" {
				return nil, code
			}
		}
		fd, err := scope.openRoot(root.Path)
		if err != nil {
			return nil, scope.syscallFailure("workspace_root_open", err)
		}
		defer unix.Close(fd)
		scope.root = fd
		switch action {
		case "FILE_LIST":
			return scope.list(ctx, input, root.Mode)
		case "FILE_STAT":
			entry, err := scope.statEntry(fd, "", input.Path, input.Path, root.Mode)
			if err != nil {
				return nil, scope.syscallFailure("entry_open", err)
			}
			return map[string]any{"entry": entry}, ""
		case "FILE_READ":
			return scope.read(input.Path, root.Mode, policy.PreviewBytes)
		case "DIRECTORY_CREATE", "FILE_CREATE":
			return scope.create(ctx, action, input, root.Mode)
		}
	}
	return nil, forbidden
}
