package files

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path"
	"regexp"
	"strings"
	"time"

	"golang.org/x/sys/unix"
)

const transferLimit int64 = 1024 * 1024 * 1024

var r2Host = regexp.MustCompile(`^[a-f0-9]{32}(\.(eu|fedramp))?\.r2\.cloudflarestorage\.com$`)
var checksumPattern = regexp.MustCompile(`^[a-f0-9]{64}$`)

func IsTransfer(action string) bool {
	return action == "FILE_IMPORT_R2" || action == "FILE_EXPORT_R2"
}

func transferURL(value string) bool {
	u, err := url.Parse(value)
	return err == nil && u.Scheme == "https" && u.User == nil && u.Port() == "" && u.Fragment == "" &&
		r2Host.MatchString(strings.ToLower(u.Hostname())) && strings.Contains(u.Path, "/vpshub-transfers/") &&
		u.Query().Get("X-Amz-Signature") != "" && len(value) <= 8192
}

func transferClient() *http.Client {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil
	transport.ResponseHeaderTimeout = 30 * time.Second
	return &http.Client{Transport: transport, CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}}
}

func transferFailure(err error) string {
	if errors.Is(err, unix.ENOSPC) {
		return "FILE_NO_SPACE"
	}
	if errors.Is(err, errBudget) {
		return "FILE_OPERATION_LIMIT"
	}
	if errors.Is(err, errArchive) {
		return "FILE_CHECKSUM_MISMATCH"
	}
	if errors.Is(err, errUnsafeType) {
		return "FILE_UNSUPPORTED_TYPE"
	}
	if errors.Is(err, errChanged) {
		return "FILE_CHANGED"
	}
	return errorCode(err)
}

func (scope *fileScope) importR2(ctx context.Context, input request) (any, string) {
	if !transferURL(input.URL) || input.Size < 0 || input.Size > transferLimit || !checksumPattern.MatchString(input.Checksum) ||
		(input.Conflict != "skip" && input.Conflict != "keep" && input.Conflict != "overwrite") {
		return nil, invalid
	}
	if code := scope.mutationPath(input.Path); code != "" {
		return nil, code
	}
	parent, base, name, err := scope.mutationParent(input.Path)
	if err != nil {
		return nil, transferFailure(err)
	}
	defer unix.Close(parent)
	result := map[string]any{"size": input.Size, "checksum": input.Checksum}
	var old unix.Stat_t
	err = unix.Fstatat(parent, name, &old, unix.AT_SYMLINK_NOFOLLOW)
	if err != nil && !errors.Is(err, unix.ENOENT) {
		return nil, errorCode(err)
	}
	overwrite := err == nil && input.Conflict == "overwrite"
	if err == nil && input.Conflict == "skip" {
		result["skipped"] = true
		return result, ""
	}
	if overwrite {
		if !scope.editable(&old) || old.Size > transferLimit {
			return nil, forbidden
		}
		pinned, err := scope.open(parent, base, name, unix.O_PATH|unix.O_NOFOLLOW, 0)
		if err != nil {
			return nil, transferFailure(err)
		}
		defer unix.Close(pinned)
		var current unix.Stat_t
		if unix.Fstat(pinned, &current) != nil || fileRevision(&current) != fileRevision(&old) {
			return nil, "FILE_CHANGED"
		}
		if size, err := unix.Listxattr(procFD(pinned), nil); err != nil || size != 0 ||
			unix.Faccessat(pinned, "", unix.R_OK|unix.W_OK, unix.AT_EMPTY_PATH|unix.AT_EACCESS) != nil {
			return nil, forbidden
		}
		original, err := os.Open(procFD(pinned))
		if err != nil {
			return nil, transferFailure(err)
		}
		err = streamArchiveFile(ctx, io.Discard, original, old.Size, make([]byte, 64*1024+256))
		original.Close()
		if err != nil {
			return nil, transferFailure(err)
		}
	}
	if err := diskSpace(parent, input.Size); err != nil {
		return nil, transferFailure(err)
	}
	stage, err := newStaging(parent)
	if err != nil {
		return nil, errorCode(err)
	}
	defer stage.close()
	cleanup := true
	defer func() {
		if cleanup {
			_ = unix.Unlinkat(stage.fd, "payload", 0)
		}
	}()
	fd, err := unix.Openat(stage.fd, "payload", unix.O_WRONLY|unix.O_CREAT|unix.O_EXCL|unix.O_CLOEXEC, 0600)
	if err != nil {
		return nil, transferFailure(err)
	}
	out := os.NewFile(uintptr(fd), "payload")
	defer out.Close()
	client := transferClient()
	defer client.CloseIdleConnections()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, input.URL, nil)
	if err != nil {
		return nil, invalid
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, "FILE_STORAGE_UNAVAILABLE"
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, "FILE_STORAGE_UNAVAILABLE"
	}
	if resp.ContentLength != input.Size {
		return nil, "FILE_CHECKSUM_MISMATCH"
	}
	hash := sha256.New()
	if err := streamArchiveFile(ctx, io.MultiWriter(out, hash), io.LimitReader(resp.Body, input.Size+1), input.Size, make([]byte, 64*1024+256)); err != nil {
		return nil, transferFailure(err)
	}
	if hex.EncodeToString(hash.Sum(nil)) != input.Checksum {
		return nil, "FILE_CHECKSUM_MISMATCH"
	}
	if overwrite {
		if err := unix.Fchown(fd, int(old.Uid), int(old.Gid)); err != nil {
			return nil, transferFailure(err)
		}
		if err := unix.Fchmod(fd, old.Mode&0777); err != nil {
			return nil, transferFailure(err)
		}
	}
	if err := out.Sync(); err != nil {
		return nil, transferFailure(err)
	}
	if ctx.Err() != nil {
		return nil, unavailable
	}
	if err := scope.verifyMutationDir(parent, base); err != nil {
		return nil, errorCode(err)
	}
	if overwrite {
		var before, newStat unix.Stat_t
		if unix.Fstatat(parent, name, &before, unix.AT_SYMLINK_NOFOLLOW) != nil || fileRevision(&before) != fileRevision(&old) || unix.Fstat(fd, &newStat) != nil {
			return nil, "FILE_CHANGED"
		}
		if err := unix.Renameat2(stage.fd, "payload", parent, name, unix.RENAME_EXCHANGE); err != nil {
			return nil, transferFailure(err)
		}
		var displaced unix.Stat_t
		if unix.Fstatat(stage.fd, "payload", &displaced, unix.AT_SYMLINK_NOFOLLOW) != nil || !sameInode(&old, &displaced) ||
			old.Mtim != displaced.Mtim || old.Size != displaced.Size || old.Mode != displaced.Mode || old.Nlink != displaced.Nlink {
			if currentAt(parent, name, &newStat) != nil || unix.Renameat2(stage.fd, "payload", parent, name, unix.RENAME_EXCHANGE) != nil {
				cleanup = false
				return nil, "FILE_WRITE_OUTCOME_UNKNOWN"
			}
			return nil, "FILE_CHANGED"
		}
		return result, ""
	}
	for attempt := 1; attempt <= 100; attempt++ {
		candidate := name
		if attempt > 1 {
			candidate = duplicateTransferName(name, attempt)
			if scope.mutationPath(path.Join(base, candidate)) != "" {
				return nil, invalid
			}
		}
		err := unix.Renameat2(stage.fd, "payload", parent, candidate, unix.RENAME_NOREPLACE)
		if err == nil {
			return result, ""
		}
		if !errors.Is(err, unix.EEXIST) {
			return nil, errorCode(err)
		}
		if input.Conflict == "skip" {
			result["skipped"] = true
			return result, ""
		}
		if input.Conflict == "overwrite" {
			return nil, "FILE_CHANGED"
		}
	}
	return nil, "FILE_ALREADY_EXISTS"
}

func duplicateTransferName(name string, attempt int) string {
	if dotenvName(name) {
		return fmt.Sprintf("%s.copy-%d", name, attempt)
	}
	ext := path.Ext(name)
	if ext == name {
		ext = ""
	}
	return fmt.Sprintf("%s (%d)%s", strings.TrimSuffix(name, ext), attempt, ext)
}

func (scope *fileScope) exportSnapshot(ctx context.Context, input request, target *os.File) error {
	buffer := make([]byte, 64*1024+256)
	if len(input.Paths) > 0 {
		if input.Path != "" || len(input.Paths) > maxBatch {
			return unix.EINVAL
		}
		names := make(map[string]bool)
		for _, name := range input.Paths {
			leaf := name
			if i := strings.LastIndex(name, "/"); i >= 0 {
				leaf = name[i+1:]
			}
			if scope.mutationPath(name) != "" || names[leaf] {
				return unix.EPERM
			}
			names[leaf] = true
		}
		input.Format = "zip"
		return scope.compressBounded(ctx, input, target, buffer, min(archiveLimit(), transferLimit-8*1024*1024))
	}
	if scope.mutationPath(input.Path) != "" {
		return unix.EPERM
	}
	fd, err := scope.open(scope.root, "", input.Path, unix.O_PATH|unix.O_NOFOLLOW, 0)
	if err != nil {
		return err
	}
	defer unix.Close(fd)
	var before, after unix.Stat_t
	if err := unix.Fstat(fd, &before); err != nil {
		return err
	}
	if before.Mode&unix.S_IFMT != unix.S_IFREG || before.Nlink != 1 {
		return errUnsafeType
	}
	if before.Size > transferLimit {
		return errBudget
	}
	if err := diskSpace(int(target.Fd()), before.Size); err != nil {
		return err
	}
	in, err := os.Open(procFD(fd))
	if err != nil {
		return err
	}
	defer in.Close()
	if err := streamArchiveFile(ctx, target, in, before.Size, buffer); err != nil {
		return err
	}
	if unix.Fstat(fd, &after) != nil || before.Ctim != after.Ctim {
		return errChanged
	}
	return nil
}

func (scope *fileScope) exportR2(ctx context.Context, input request) (any, string) {
	if !transferURL(input.URL) {
		return nil, invalid
	}
	temp, err := os.CreateTemp("", ".vpshub-fs-export-")
	if err != nil {
		return nil, transferFailure(err)
	}
	defer temp.Close()
	// An unlinked file is reclaimed automatically even if systemd kills Agent.
	if err := os.Remove(temp.Name()); err != nil {
		return nil, transferFailure(err)
	}
	if err := scope.exportSnapshot(ctx, input, temp); err != nil {
		return nil, transferFailure(err)
	}
	stat, err := temp.Stat()
	if err != nil {
		return nil, transferFailure(err)
	}
	if stat.Size() > transferLimit {
		return nil, "FILE_OPERATION_LIMIT"
	}
	hash := sha256.New()
	reader := io.NewSectionReader(temp, 0, stat.Size())
	if err := streamArchiveFile(ctx, hash, reader, stat.Size(), make([]byte, 64*1024+256)); err != nil {
		return nil, transferFailure(err)
	}
	client := transferClient()
	defer client.CloseIdleConnections()
	var body io.Reader = io.NewSectionReader(temp, 0, stat.Size())
	if stat.Size() == 0 {
		body = http.NoBody
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, input.URL, body)
	if err != nil {
		return nil, invalid
	}
	req.ContentLength = stat.Size()
	req.Header.Set("If-None-Match", "*")
	resp, err := client.Do(req)
	if err != nil {
		return nil, "FILE_STORAGE_UNAVAILABLE"
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, "FILE_STORAGE_UNAVAILABLE"
	}
	return map[string]any{"size": stat.Size(), "checksum": hex.EncodeToString(hash.Sum(nil))}, ""
}
