package files

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/sys/unix"
)

const confined = unix.RESOLVE_BENEATH | unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_MAGICLINKS | unix.RESOLVE_NO_XDEV

type Entry struct {
	Name       string  `json:"name"`
	Path       string  `json:"path"`
	Type       string  `json:"type"`
	Size       int64   `json:"size"`
	ModifiedAt string  `json:"modifiedAt"`
	Mode       string  `json:"mode"`
	Owner      string  `json:"owner"`
	Group      string  `json:"group"`
	Hidden     bool    `json:"hidden"`
	Readable   bool    `json:"readable"`
	Writable   bool    `json:"writable"`
	Actions    *Access `json:"actions,omitempty"`
}

type Access struct {
	Edit        bool `json:"edit"`
	Copy        bool `json:"copy"`
	Change      bool `json:"change"`
	Destination bool `json:"destination"`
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
	return scope.statEntryWithAccess(parent, base, filename, relative, mode, nil)
}

func (scope *fileScope) statEntryWithAccess(parent int, base, filename, relative, mode string, parentWrite *bool) (Entry, error) {
	fd, err := scope.open(parent, base, filename, unix.O_PATH|unix.O_NOFOLLOW, 0)
	if err != nil {
		return Entry{}, err
	}
	defer unix.Close(fd)
	var stat unix.Stat_t
	if err := unix.Fstat(fd, &stat); err != nil {
		return Entry{}, syscallStage{"entry_stat", err}
	}
	entry := metadata(fd, relative, mode, &stat)
	if scope.administrator && entry.Type == "directory" {
		entry.Writable = entry.Writable && scope.mutationPath(path.Join(relative, "vpshub-destination")) == "" &&
			scope.verifyMutationDir(fd, relative) == nil
	}
	if parentWrite != nil {
		entry.Actions = &Access{}
		if scope.mutationPath(relative) == "" && scope.protected != nil {
			entry.Actions.Copy = entry.Readable && mode == "READ_WRITE"
			entry.Actions.Change = *parentWrite && (entry.Type == "directory" || entry.Type == "file" && stat.Nlink == 1)
			if scope.administrator {
				parentMount, parentErr := mountStat(parent)
				entryMount, entryErr := mountStat(fd)
				if parentErr != nil || entryErr != nil || parentMount.Mnt_id != entryMount.Mnt_id {
					entry.Actions.Copy = false
					entry.Actions.Change = false
				}
			}
			if entry.Actions.Change && entry.Readable && entry.Writable && scope.editable(&stat) && stat.Size <= maxEditBytes {
				size, err := unix.Listxattr(procFD(fd), nil)
				entry.Actions.Edit = err == nil && size == 0
			}
		}
	}
	if scope.administrator && entry.Type == "file" {
		entry.Writable = entry.Writable && scope.editable(&stat)
		if entry.Writable {
			size, err := unix.Listxattr(procFD(fd), nil)
			entry.Writable = err == nil && size == 0
		}
	}
	return entry, nil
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
	var items []listItem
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
			folded := strings.ToLower(name)
			if !safeName(name) || scope.check(path.Join(input.Path, name)) != "" ||
				(!input.Hidden && strings.HasPrefix(name, ".")) || !strings.Contains(folded, search) {
				continue
			}
			// Get only the type before sorting. Resolve access and full metadata for the selected page.
			var stat unix.Stat_t
			if unix.Fstatat(fd, name, &stat, unix.AT_SYMLINK_NOFOLLOW) == nil {
				items = append(items, listItem{name: name, folded: folded, directory: stat.Mode&unix.S_IFMT == unix.S_IFDIR})
			}
		}
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, scope.syscallFailure("directory_scan", err)
		}
	}
	slices.SortFunc(items, func(left, right listItem) int { return compareListItems(left, right, input.Sort == "desc") })
	parentWrite := mode == "READ_WRITE" && scope.protected != nil &&
		scope.mutationPath(path.Join(input.Path, "vpshub-destination")) == "" &&
		unix.Faccessat(fd, "", unix.W_OK|unix.X_OK, unix.AT_EMPTY_PATH|unix.AT_EACCESS) == nil &&
		scope.verifyMutationDir(fd, input.Path) == nil
	start := min((input.Page-1)*input.Limit, len(items))
	entries := make([]Entry, 0, input.Limit)
	for _, item := range items[start:min(start+input.Limit, len(items))] {
		if entry, err := scope.statEntryWithAccess(fd, input.Path, item.name, path.Join(input.Path, item.name), mode, &parentWrite); err == nil {
			entries = append(entries, entry)
		}
	}
	var stat unix.Stat_t
	if err := unix.Fstat(fd, &stat); err != nil {
		return nil, scope.syscallFailure("directory_stat", err)
	}
	directory := metadata(fd, input.Path, mode, &stat)
	if scope.administrator {
		directory.Writable = parentWrite
	}
	directory.Actions = &Access{Destination: parentWrite}
	return map[string]any{"entries": entries, "total": len(items), "directory": directory}, ""
}

func (scope *fileScope) read(relative, mode string, limit int, edit bool) (any, string) {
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
	if !textFile(data) {
		return nil, "FILE_BINARY"
	}
	if (scope.full || edit) && privateKeyContent(data) {
		return nil, forbidden
	}
	entry := metadata(fd, relative, mode, &after)
	if edit {
		parent, _, _, err := scope.mutationParent(relative)
		entry.Writable = entry.Writable && scope.editable(&after) && err == nil
		if err == nil {
			entry.Writable = entry.Writable && unix.Faccessat(parent, "", unix.W_OK|unix.X_OK, unix.AT_EMPTY_PATH|unix.AT_EACCESS) == nil
			unix.Close(parent)
		}
		size, err := unix.Listxattr(procFD(fd), nil)
		entry.Writable = entry.Writable && err == nil && size == 0
		return map[string]any{"entry": entry, "content": string(data), "revision": fileRevision(&after)}, ""
	}
	return map[string]any{"entry": entry, "content": string(data)}, ""
}

func textFile(data []byte) bool {
	return utf8.Valid(data) && bytes.IndexFunc(data, func(r rune) bool {
		return (r < 32 && r != '\t' && r != '\n' && r != '\r') || r == 127
	}) < 0
}

func (scope *fileScope) create(ctx context.Context, action string, input request, mode string) (any, string) {
	if mode != "READ_WRITE" {
		return nil, forbidden
	}
	if !safeName(input.Name) || len(input.Content) > 2048 || !utf8.ValidString(input.Content) || strings.ContainsRune(input.Content, 0) {
		return nil, invalid
	}
	if code := scope.check(path.Join(input.Path, input.Name)); code != "" {
		return nil, code
	}
	if scope.administrator {
		if code := scope.mutationPath(path.Join(input.Path, input.Name)); code != "" {
			return nil, code
		}
	}
	parent, err := scope.open(scope.root, "", input.Path, unix.O_PATH|unix.O_DIRECTORY|unix.O_NOFOLLOW, 0)
	if err != nil {
		return nil, scope.syscallFailure("create_parent_open", err)
	}
	defer unix.Close(parent)
	if ctx.Err() != nil {
		return nil, unavailable
	}
	if scope.useOpenat || scope.administrator {
		if err := verifyDescriptorPath(parent, path.Join(scope.rootPath, input.Path)); err != nil {
			return nil, scope.syscallFailure("create_parent_verify", err)
		}
	}
	if scope.administrator {
		if err := scope.verifyMutationDir(parent, input.Path); err != nil {
			return nil, scope.syscallFailure("create_parent_policy", err)
		}
	}
	if action == "DIRECTORY_CREATE" {
		if err = unix.Mkdirat(parent, input.Name, 0750); err != nil {
			return nil, scope.syscallFailure("directory_create", err)
		}
	} else {
		fileMode := uint64(0640)
		if scope.administrator && dotenvName(input.Name) {
			if privateKeyContent([]byte(input.Content)) {
				return nil, forbidden
			}
			fileMode = 0600
		}
		var existing unix.Stat_t
		if err = unix.Fstatat(parent, input.Name, &existing, unix.AT_SYMLINK_NOFOLLOW); err == nil {
			return nil, "FILE_ALREADY_EXISTS"
		}
		if !errors.Is(err, unix.ENOENT) {
			return nil, scope.syscallFailure("create_name_check", err)
		}
		fd, err := scope.open(parent, input.Path, ".", unix.O_TMPFILE|unix.O_WRONLY, fileMode)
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
		if scope.useOpenat || scope.administrator {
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
	return execute(ctx, action, data, statePath, false, nil)
}

func ExecuteDiagnosed(ctx context.Context, action string, data []byte, statePath string, administrator bool) (any, string, Diagnostic) {
	var diagnostic Diagnostic
	result, code := execute(ctx, action, data, statePath, administrator, &diagnostic)
	return result, code, diagnostic
}

func execute(ctx context.Context, action string, data []byte, statePath string, administrator bool, diagnostic *Diagnostic) (any, string) {
	var input request
	data = bytes.TrimSpace(data)
	limit := 16 * 1024
	if action == "FILE_SAVE" || action == "FILE_DELETE" || IsArchive(action) || IsTransfer(action) {
		limit = 512 * 1024
	}
	if len(data) > limit || len(data) == 0 || data[0] != '{' || !decode(data, &input) {
		return nil, "INVALID_PAYLOAD"
	}
	if code := safePath(input.Path, administrator); code != "" {
		return nil, code
	}
	policy, code := loadPolicy(diagnostic, administrator)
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
		scope := fileScope{full: policy.FullFilesystem, administrator: administrator, diag: diagnostic}
		if scope.full || advancedAction(action) || IsArchive(action) || IsTransfer(action) {
			var err error
			scope.protected, err = protectedPaths(statePath, administrator)
			if err != nil {
				diagnostic.note("protected_path_resolution", err)
				return nil, unavailable
			}
			if code := scope.check(input.Path); code != "" {
				return nil, code
			}
		}
		if action == "FILE_LIST" && !scope.full {
			scope.protected, _ = protectedPaths(statePath, false)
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
			return scope.read(input.Path, root.Mode, policy.PreviewBytes, false)
		case "FILE_EDIT":
			if code := scope.mutationPath(input.Path); code != "" {
				return nil, code
			}
			return scope.read(input.Path, root.Mode, min(policy.PreviewBytes, maxEditBytes), true)
		case "DIRECTORY_CREATE", "FILE_CREATE":
			return scope.create(ctx, action, input, root.Mode)
		case "FILE_SAVE", "FILE_RENAME", "FILE_COPY", "FILE_MOVE", "FILE_DUPLICATE", "FILE_DELETE":
			if root.Mode != "READ_WRITE" {
				return nil, forbidden
			}
			return scope.mutate(ctx, action, input)
		case "FILE_ARCHIVE_CREATE", "FILE_ARCHIVE_EXTRACT":
			if root.Mode != "READ_WRITE" {
				return nil, forbidden
			}
			return scope.archive(ctx, action, input)
		case "FILE_IMPORT_R2":
			if root.Mode != "READ_WRITE" {
				return nil, forbidden
			}
			return scope.importR2(ctx, input)
		case "FILE_EXPORT_R2":
			return scope.exportR2(ctx, input)
		}
	}
	return nil, forbidden
}
