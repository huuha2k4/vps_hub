package files

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"strconv"
	"strings"

	"golang.org/x/sys/unix"
)

const (
	maxEditBytes       = 64 * 1024
	maxBatch           = 20
	maxMutationEntries = 1000
	maxCopyBytes       = 64 * 1024 * 1024
	stagePrefix        = ".vpshub-fs-"
)

var errBudget = errors.New("mutation budget")
var errChanged = errors.New("entry changed")
var errUnsafeType = errors.New("unsafe entry type")

func advancedAction(action string) bool {
	switch action {
	case "FILE_EDIT", "FILE_SAVE", "FILE_RENAME", "FILE_COPY", "FILE_MOVE", "FILE_DUPLICATE", "FILE_DELETE":
		return true
	}
	return false
}

func (scope *fileScope) mutationPath(relative string) string {
	if relative == "" {
		return forbidden
	}
	if code := safePath(relative, scope.administrator); code != "" {
		return code
	}
	for _, name := range strings.Split(relative, "/") {
		if strings.HasPrefix(name, stagePrefix) {
			return forbidden
		}
	}
	// Advanced operations apply sensitive-path rules in workspaces as well.
	check := *scope
	check.full = true
	absolute := path.Join(scope.rootPath, relative)
	if !scope.administrator {
		for _, tree := range []string{"/bin", "/sbin", "/lib", "/lib64", "/usr", "/snap"} {
			if atOrBelow(absolute, tree) {
				return forbidden
			}
		}
	}
	return check.check(strings.TrimPrefix(absolute, "/"))
}

func procFD(fd int) string { return "/proc/self/fd/" + strconv.Itoa(fd) }

func fileRevision(st *unix.Stat_t) string {
	sum := sha256.Sum256(fmt.Appendf(nil, "%d:%d:%d:%d:%d:%d:%d", st.Dev, st.Ino, st.Size,
		st.Mtim.Sec, st.Mtim.Nsec, st.Ctim.Sec, st.Ctim.Nsec))
	return hex.EncodeToString(sum[:])
}

func (scope *fileScope) editable(st *unix.Stat_t) bool {
	return st.Mode&unix.S_IFMT == unix.S_IFREG && st.Nlink == 1 && (scope.administrator || st.Uid == uint32(os.Geteuid())) && st.Mode&07000 == 0
}

func (scope *fileScope) mutationFailure(stage string, err error) string {
	scope.diag.note(stage, err)
	switch {
	case errors.Is(err, errBudget):
		return "FILE_OPERATION_LIMIT"
	case errors.Is(err, errChanged):
		return "FILE_CHANGED"
	case errors.Is(err, errUnsafeType):
		return "FILE_UNSUPPORTED_TYPE"
	default:
		return errorCode(err)
	}
}

func (scope *fileScope) mutationParent(relative string) (int, string, string, error) {
	parent := path.Dir(relative)
	if parent == "." {
		parent = ""
	}
	fd, err := scope.open(scope.root, "", parent, unix.O_PATH|unix.O_DIRECTORY|unix.O_NOFOLLOW, 0)
	if err == nil {
		err = scope.verifyMutationDir(fd, parent)
		if err != nil {
			unix.Close(fd)
			fd = -1
		}
	}
	return fd, parent, path.Base(relative), err
}

// A third party who can rename a directory or its children can race Linux
// name-based rename/unlink. Mutations require trusted directory owners and
// no group/other write access. Sticky ancestors like /tmp are safe when the
// next directory in the chain also has a trusted owner.
func (scope *fileScope) verifyMutationDir(fd int, relative string) error {
	absolute := path.Join(scope.rootPath, relative)
	if err := verifyDescriptorPath(fd, absolute); err != nil {
		return err
	}
	flags := unix.O_PATH | unix.O_DIRECTORY | unix.O_NOFOLLOW | unix.O_CLOEXEC
	current, err := unix.Open("/", flags, 0)
	if err != nil {
		return err
	}
	defer func() { unix.Close(current) }()
	segments := strings.Split(strings.TrimPrefix(absolute, "/"), "/")
	if absolute == "/" {
		segments = nil
	}
	var st unix.Stat_t
	for i := 0; ; i++ {
		if err := unix.Fstat(current, &st); err != nil {
			return err
		}
		terminal := i == len(segments)
		if scope.administrator {
			if st.Mode&0002 != 0 && (st.Uid != 0 || st.Mode&unix.S_ISVTX == 0) {
				return unix.EPERM
			}
		} else if st.Uid != 0 && st.Uid != uint32(os.Geteuid()) ||
			st.Mode&0022 != 0 && (terminal || st.Mode&unix.S_ISVTX == 0) {
			return unix.EPERM
		}
		if terminal {
			break
		}
		next, err := unix.Openat(current, segments[i], flags, 0)
		if err != nil {
			return err
		}
		unix.Close(current)
		current = next
	}
	var pinned unix.Stat_t
	if err := unix.Fstat(fd, &pinned); err != nil {
		return err
	}
	if !sameInode(&st, &pinned) {
		return errChanged
	}
	return nil
}

func sameInode(a, b *unix.Stat_t) bool {
	return a.Dev == b.Dev && a.Ino == b.Ino && a.Mode&unix.S_IFMT == b.Mode&unix.S_IFMT
}

func currentAt(parent int, name string, expected *unix.Stat_t) error {
	var current unix.Stat_t
	if err := unix.Fstatat(parent, name, &current, unix.AT_SYMLINK_NOFOLLOW); err != nil {
		return err
	}
	if !sameInode(&current, expected) {
		return errChanged
	}
	return nil
}

// A private directory keeps unpublished files out of the destination namespace.
// All staging I/O is relative to its pinned descriptor.
type staging struct {
	parent int
	fd     int
	name   string
	stat   unix.Stat_t
}

func newStaging(parent int) (*staging, error) {
	var token [16]byte
	if _, err := rand.Read(token[:]); err != nil {
		return nil, err
	}
	name := stagePrefix + hex.EncodeToString(token[:])
	if err := unix.Mkdirat(parent, name, 0700); err != nil {
		return nil, err
	}
	fd, err := unix.Openat(parent, name, unix.O_PATH|unix.O_DIRECTORY|unix.O_CLOEXEC|unix.O_NOFOLLOW, 0)
	if err != nil {
		return nil, err
	}
	stage := &staging{parent: parent, fd: fd, name: name}
	if err := unix.Fstat(fd, &stage.stat); err != nil {
		unix.Close(fd)
		return nil, err
	}
	if stage.stat.Uid != uint32(os.Geteuid()) || stage.stat.Mode&0077 != 0 {
		unix.Close(fd)
		return nil, unix.EPERM
	}
	return stage, nil
}

func (stage *staging) close() {
	defer unix.Close(stage.fd)
	if currentAt(stage.parent, stage.name, &stage.stat) == nil {
		// An uncertain exchange can intentionally leave the displaced file here.
		_ = unix.Unlinkat(stage.parent, stage.name, unix.AT_REMOVEDIR)
	}
}

func (scope *fileScope) save(ctx context.Context, input request) (any, string) {
	data := []byte(input.Content)
	if len(data) > maxEditBytes {
		return nil, "FILE_TOO_LARGE"
	}
	if !textFile(data) {
		return nil, "FILE_BINARY"
	}
	if privateKeyContent(data) {
		return nil, forbidden
	}
	parent, base, name, err := scope.mutationParent(input.Path)
	if err != nil {
		return nil, scope.mutationFailure("save_parent", err)
	}
	defer unix.Close(parent)
	fd, err := scope.open(parent, base, name, unix.O_PATH|unix.O_NOFOLLOW, 0)
	if err != nil {
		return nil, scope.mutationFailure("save_open", err)
	}
	defer unix.Close(fd)
	var old unix.Stat_t
	if err = unix.Fstat(fd, &old); err != nil {
		return nil, scope.mutationFailure("save_stat", err)
	}
	if !scope.editable(&old) || unix.Faccessat(fd, "", unix.R_OK|unix.W_OK, unix.AT_EMPTY_PATH|unix.AT_EACCESS) != nil {
		return nil, forbidden
	}
	// Atomic replacement cannot inherit an original ACL, capability or label
	// safely. Leave files with extended metadata untouched.
	if size, err := unix.Listxattr(procFD(fd), nil); err != nil || size != 0 {
		return nil, forbidden
	}
	if old.Size > maxEditBytes || fileRevision(&old) != input.Revision {
		return nil, "FILE_CHANGED"
	}
	original, err := os.Open(procFD(fd))
	if err != nil {
		return nil, scope.mutationFailure("save_read_original", err)
	}
	defer original.Close()
	previous, err := io.ReadAll(io.LimitReader(original, maxEditBytes+1))
	if err != nil {
		return nil, scope.mutationFailure("save_read_original", err)
	}
	if len(previous) > maxEditBytes {
		return nil, "FILE_CHANGED"
	}
	if !textFile(previous) {
		return nil, "FILE_BINARY"
	}
	if privateKeyContent(previous) {
		return nil, forbidden
	}
	stage, err := newStaging(parent)
	if err != nil {
		return nil, scope.mutationFailure("save_stage", err)
	}
	defer stage.close()
	next, err := unix.Openat(stage.fd, "entry", unix.O_CREAT|unix.O_EXCL|unix.O_WRONLY|unix.O_CLOEXEC|unix.O_NOFOLLOW, 0600)
	if err != nil {
		return nil, scope.mutationFailure("save_create", err)
	}
	output := os.NewFile(uintptr(next), "staged")
	defer output.Close()
	var replacement unix.Stat_t
	cleanup := true
	defer func() {
		if cleanup {
			_ = unix.Unlinkat(stage.fd, "entry", 0)
		}
	}()
	if err = unix.Fstat(next, &replacement); err == nil && (replacement.Uid != old.Uid || replacement.Gid != old.Gid) {
		err = unix.Fchown(next, int(old.Uid), int(old.Gid))
	}
	if err == nil {
		err = unix.Fchmod(next, old.Mode&0777)
	}
	if err == nil {
		_, err = output.Write(data)
	}
	if err == nil {
		err = output.Sync()
	}
	if err != nil {
		return nil, scope.mutationFailure("save_write", err)
	}
	var current unix.Stat_t
	if ctx.Err() != nil {
		return nil, unavailable
	}
	if err = verifyDescriptorPath(parent, path.Join(scope.rootPath, base)); err != nil {
		return nil, scope.mutationFailure("save_parent_verify", err)
	}
	if err = unix.Fstatat(parent, name, &current, unix.AT_SYMLINK_NOFOLLOW); err != nil || fileRevision(&current) != input.Revision {
		return nil, "FILE_CHANGED"
	}
	if err = unix.Renameat2(stage.fd, "entry", parent, name, unix.RENAME_EXCHANGE); err != nil {
		return nil, scope.mutationFailure("save_exchange", err)
	}
	cleanup = false
	// Exchange preserves any inode a concurrent writer put at the destination.
	// Verify the displaced inode and its bytes before discarding it.
	var displaced unix.Stat_t
	err = unix.Fstatat(stage.fd, "entry", &displaced, unix.AT_SYMLINK_NOFOLLOW)
	_, seekErr := original.Seek(0, io.SeekStart)
	after, readErr := io.ReadAll(io.LimitReader(original, maxEditBytes+1))
	if err != nil || seekErr != nil || readErr != nil || !sameInode(&old, &displaced) || old.Mtim != displaced.Mtim ||
		old.Size != displaced.Size || old.Mode != displaced.Mode || old.Uid != displaced.Uid || old.Gid != displaced.Gid ||
		displaced.Nlink != 1 || !bytes.Equal(previous, after) {
		// Retain both versions if another filesystem actor prevents a safe rollback.
		if currentAt(parent, name, &replacement) != nil ||
			unix.Renameat2(stage.fd, "entry", parent, name, unix.RENAME_EXCHANGE) != nil ||
			currentAt(stage.fd, "entry", &replacement) != nil {
			return nil, "FILE_WRITE_OUTCOME_UNKNOWN"
		}
		cleanup = true
		return nil, "FILE_CHANGED"
	}
	cleanup = true
	if unix.Fstat(next, &replacement) != nil || currentAt(parent, name, &replacement) != nil {
		cleanup = false
		return nil, "FILE_WRITE_OUTCOME_UNKNOWN"
	}
	return map[string]any{"revision": fileRevision(&replacement)}, ""
}

type mutationNode struct {
	relative string
	name     string
	stat     unix.Stat_t
	mount    uint64
	children []*mutationNode
}

func (node *mutationNode) directory() bool { return node.stat.Mode&unix.S_IFMT == unix.S_IFDIR }

type mutationBudget struct {
	entries   int
	bytes     int64
	byteLimit int64
}

// Scan first, so forbidden descendants and resource limits fail before any
// user-visible entry is changed. Keep metadata, never open descriptors, per node.
func (scope *fileScope) scan(ctx context.Context, parent int, base, relative string, budget *mutationBudget, copying bool) (*mutationNode, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if budget.entries >= maxMutationEntries {
		return nil, errBudget
	}
	budget.entries++
	if scope.mutationPath(relative) != "" {
		return nil, unix.EPERM
	}
	name := path.Base(relative)
	fd, err := scope.open(parent, base, name, unix.O_PATH|unix.O_NOFOLLOW, 0)
	if err != nil {
		return nil, err
	}
	defer unix.Close(fd)
	a, err := mountStat(parent)
	if err != nil {
		return nil, err
	}
	b, err := mountStat(fd)
	if err != nil {
		return nil, err
	}
	if a.Mnt_id != b.Mnt_id {
		return nil, unix.EXDEV
	}
	node := &mutationNode{relative: relative, name: name, mount: b.Mnt_id}
	if err = unix.Fstat(fd, &node.stat); err != nil {
		return nil, err
	}
	if !node.directory() {
		if node.stat.Mode&unix.S_IFMT != unix.S_IFREG {
			return nil, errUnsafeType
		}
		if node.stat.Nlink != 1 {
			return nil, unix.EPERM
		}
		if copying {
			limit := budget.byteLimit
			if limit == 0 {
				limit = maxCopyBytes
			}
			if node.stat.Size < 0 || node.stat.Size > limit-budget.bytes {
				return nil, errBudget
			}
			budget.bytes += node.stat.Size
		}
		return node, nil
	}
	if !copying {
		if err := scope.verifyMutationDir(fd, relative); err != nil {
			return nil, err
		}
	}
	dir, err := os.Open(procFD(fd))
	if err != nil {
		return nil, err
	}
	names, err := dir.Readdirnames(maxMutationEntries - budget.entries + 1)
	closeErr := dir.Close()
	if err != nil && !errors.Is(err, io.EOF) {
		return nil, err
	}
	if closeErr != nil {
		return nil, closeErr
	}
	if len(names) > maxMutationEntries-budget.entries {
		return nil, errBudget
	}
	for _, name := range names {
		child, err := scope.scan(ctx, fd, relative, path.Join(relative, name), budget, copying)
		if err != nil {
			return nil, err
		}
		node.children = append(node.children, child)
	}
	return node, currentAt(parent, node.name, &node.stat)
}

func openNode(parent int, node *mutationNode) (int, error) {
	fd, err := unix.Openat(parent, node.name, unix.O_PATH|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		return -1, err
	}
	var present unix.Stat_t
	if err = unix.Fstat(fd, &present); err != nil || !sameInode(&present, &node.stat) || present.Ctim != node.stat.Ctim {
		unix.Close(fd)
		return -1, errChanged
	}
	mount, err := mountStat(fd)
	if err != nil || mount.Mnt_id != node.mount {
		unix.Close(fd)
		return -1, unix.EXDEV
	}
	return fd, nil
}

func (scope *fileScope) copyNode(ctx context.Context, source, target int, name string, node *mutationNode, buf []byte) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	fd, err := openNode(source, node)
	if err != nil {
		return err
	}
	defer unix.Close(fd)
	if node.directory() {
		if err := verifyDescriptorPath(fd, path.Join(scope.rootPath, node.relative)); err != nil {
			return err
		}
		if err := unix.Mkdirat(target, name, 0700); err != nil {
			return err
		}
		dest, err := unix.Openat(target, name, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
		if err != nil {
			return err
		}
		defer unix.Close(dest)
		for _, child := range node.children {
			if err := scope.copyNode(ctx, fd, dest, child.name, child, buf); err != nil {
				return err
			}
		}
	} else {
		in, err := os.Open(procFD(fd))
		if err != nil {
			return err
		}
		defer in.Close()
		dest, err := unix.Openat(target, name, unix.O_WRONLY|unix.O_CREAT|unix.O_EXCL|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0600|node.stat.Mode&0100)
		if err != nil {
			return err
		}
		out := os.NewFile(uintptr(dest), "copied")
		defer out.Close()
		var emitted int64
		tail := 0
		for {
			if err := ctx.Err(); err != nil {
				return err
			}
			n, err := in.Read(buf[tail:])
			emitted += int64(n)
			if emitted > node.stat.Size {
				return errChanged
			}
			if privateKeyContent(buf[:tail+n]) {
				return unix.EPERM
			}
			if _, writeErr := out.Write(buf[tail : tail+n]); writeErr != nil {
				return writeErr
			}
			end := tail + n
			tail = min(end, 256)
			copy(buf, buf[end-tail:end])
			if errors.Is(err, io.EOF) {
				break
			}
			if err != nil {
				return err
			}
		}
		if emitted != node.stat.Size {
			return errChanged
		}
		if err := out.Sync(); err != nil {
			return err
		}
	}
	var current unix.Stat_t
	if err := unix.Fstat(fd, &current); err != nil || current.Ctim != node.stat.Ctim {
		return errChanged
	}
	return currentAt(source, node.name, &current)
}

func cleanCopy(parent int, name string, node *mutationNode, mount uint64) {
	if !node.directory() {
		_ = unix.Unlinkat(parent, name, 0)
		return
	}
	fd, err := unix.Openat(parent, name, unix.O_PATH|unix.O_DIRECTORY|unix.O_CLOEXEC|unix.O_NOFOLLOW, 0)
	if err != nil {
		return
	}
	defer unix.Close(fd)
	actual, err := mountStat(fd)
	if err != nil || actual.Mnt_id != mount {
		return
	}
	for _, child := range node.children {
		cleanCopy(fd, child.name, child, mount)
	}
	_ = unix.Unlinkat(parent, name, unix.AT_REMOVEDIR)
}

func (scope *fileScope) deleteNode(ctx context.Context, parent int, node *mutationNode, changed *int) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	fd, err := openNode(parent, node)
	if err != nil {
		return err
	}
	defer unix.Close(fd)
	if err := verifyDescriptorPath(fd, path.Join(scope.rootPath, node.relative)); err != nil {
		return err
	}
	flags := 0
	if node.directory() {
		if err := scope.verifyMutationDir(fd, node.relative); err != nil {
			return err
		}
		flags = unix.AT_REMOVEDIR
		for _, child := range node.children {
			if err := scope.deleteNode(ctx, fd, child, changed); err != nil {
				return err
			}
		}
	}
	if err := verifyDescriptorPath(parent, path.Join(scope.rootPath, path.Dir(node.relative))); err != nil {
		return err
	}
	if err := currentAt(parent, node.name, &node.stat); err != nil {
		return err
	}
	if err := unix.Unlinkat(parent, node.name, flags); err != nil {
		return err
	}
	(*changed)++
	return nil
}

func (scope *fileScope) mutate(ctx context.Context, action string, input request) (any, string) {
	if action == "FILE_SAVE" {
		if code := scope.mutationPath(input.Path); code != "" {
			return nil, code
		}
		return scope.save(ctx, input)
	}
	paths := []string{input.Path}
	if action == "FILE_DELETE" {
		paths = input.Paths
		if len(paths) == 0 || len(paths) > maxBatch {
			return nil, invalid
		}
	}
	for i, relative := range paths {
		if code := scope.mutationPath(relative); code != "" {
			return nil, code
		}
		for j := range i {
			if atOrBelow(paths[j], relative) || atOrBelow(relative, paths[j]) {
				return nil, invalid
			}
		}
	}
	copying := action == "FILE_COPY" || action == "FILE_DUPLICATE"
	budget := &mutationBudget{}
	nodes := make([]*mutationNode, 0, len(paths))
	for _, relative := range paths {
		parent, base, _, err := scope.mutationParent(relative)
		if err != nil {
			return nil, scope.mutationFailure("mutation_parent", err)
		}
		node, err := scope.scan(ctx, parent, base, relative, budget, copying)
		unix.Close(parent)
		if err != nil {
			return nil, scope.mutationFailure("mutation_preflight", err)
		}
		nodes = append(nodes, node)
	}
	if action == "FILE_DELETE" {
		changed := 0
		for _, node := range nodes {
			parent, _, _, err := scope.mutationParent(node.relative)
			if err == nil {
				err = scope.deleteNode(ctx, parent, node, &changed)
				unix.Close(parent)
			}
			if err != nil {
				if changed > 0 {
					scope.diag.note("delete_partial", err)
					return nil, "FILE_PARTIAL_FAILURE"
				}
				return nil, scope.mutationFailure("delete", err)
			}
		}
		return map[string]any{"count": len(nodes)}, ""
	}

	target := input.Destination
	if (action == "FILE_RENAME" || action == "FILE_DUPLICATE") && path.Dir(target) != path.Dir(input.Path) {
		return nil, invalid
	}
	if code := scope.mutationPath(target); code != "" {
		return nil, code
	}
	if atOrBelow(target, input.Path) {
		return nil, invalid
	}
	source, sourceBase, sourceName, err := scope.mutationParent(input.Path)
	if err != nil {
		return nil, scope.mutationFailure("mutation_source", err)
	}
	defer unix.Close(source)
	dest, destBase, destName, err := scope.mutationParent(target)
	if err != nil {
		return nil, scope.mutationFailure("mutation_destination", err)
	}
	defer unix.Close(dest)
	sourceMount, err := mountStat(source)
	if err != nil {
		return nil, scope.mutationFailure("mutation_source_mount", err)
	}
	destMount, err := mountStat(dest)
	if err != nil || sourceMount.Mnt_id != destMount.Mnt_id {
		return nil, forbidden
	}
	var existing unix.Stat_t
	if err = unix.Fstatat(dest, destName, &existing, unix.AT_SYMLINK_NOFOLLOW); err == nil {
		return nil, "FILE_ALREADY_EXISTS"
	}
	if !errors.Is(err, unix.ENOENT) {
		return nil, scope.mutationFailure("mutation_destination_conflict_check", err)
	}
	publish := func(from int, name string) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := verifyDescriptorPath(source, path.Join(scope.rootPath, sourceBase)); err != nil {
			return err
		}
		if err := verifyDescriptorPath(dest, path.Join(scope.rootPath, destBase)); err != nil {
			return err
		}
		fd, err := openNode(source, nodes[0])
		if err != nil {
			return err
		}
		unix.Close(fd)
		return unix.Renameat2(from, name, dest, destName, unix.RENAME_NOREPLACE)
	}
	if copying {
		stage, err := newStaging(dest)
		if err != nil {
			return nil, scope.mutationFailure("copy_stage", err)
		}
		defer stage.close()
		err = scope.copyNode(ctx, source, stage.fd, "entry", nodes[0], make([]byte, 64*1024+256))
		if err == nil {
			err = publish(stage.fd, "entry")
		}
		if err != nil {
			// Staged objects are created by this task under a private pinned fd.
			cleanCopy(stage.fd, "entry", nodes[0], destMount.Mnt_id)
			return nil, scope.mutationFailure("copy", err)
		}
	} else if err := publish(source, sourceName); err != nil {
		return nil, scope.mutationFailure("rename", err)
	}
	return map[string]any{"count": 1}, ""
}
