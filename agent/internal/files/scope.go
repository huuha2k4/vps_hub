package files

import (
	"bufio"
	"errors"
	"io"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"

	"golang.org/x/sys/unix"
)

type fileScope struct {
	root          int
	rootPath      string
	full          bool
	administrator bool
	useOpenat     bool
	mounts        map[uint64]fileMount
	devices       map[string]int
	protected     []string
	mountErr      error
	diag          *Diagnostic
}

var protectedTrees = []string{
	"/boot", "/dev", "/etc", "/proc", "/root", "/run", "/sys",
	"/var/lib/vpshub-agent", "/var/lib/private", "/var/lib/docker", "/var/lib/containerd",
	"/var/lib/containers", "/var/lib/kubelet", "/var/lib/systemd", "/var/backups", "/var/log", "/var/spool", "/usr/local/bin",
}

var administratorProtectedTrees = []string{
	"/dev", "/proc", "/sys", "/run", "/var/run",
	"/etc/vpshub-agent", "/var/lib/vpshub-agent", "/usr/local/bin/vpshub-agent",
	"/etc/systemd", "/usr/lib/systemd", "/usr/local/lib/systemd",
	"/etc/ld.so.preload", "/etc/ssh", "/etc/ssl/private", "/etc/letsencrypt", "/etc/pam.d",
	"/etc/security", "/etc/gshadow-", "/etc/shadow-", "/etc/passwd-", "/etc/group-", "/etc/group",
	"/var/lib/private", "/var/lib/docker", "/var/lib/containerd", "/var/lib/containers", "/var/lib/kubelet",
}

func atOrBelow(name, tree string) bool {
	return name == tree || tree == "/" || strings.HasPrefix(name, tree+"/")
}

func protectedPaths(statePath string, administrator bool) ([]string, error) {
	names := []string{statePath}
	if !administrator {
		names = append(names, policyFilename())
	}
	protected := make([]string, 0, len(names)*2)
	for _, name := range names {
		if name == "" {
			continue
		}
		absolute, err := filepath.Abs(name)
		if err != nil {
			return nil, err
		}
		canonical, err := filepath.EvalSymlinks(absolute)
		if err != nil {
			return nil, err
		}
		protected = append(protected, absolute)
		if canonical != absolute {
			protected = append(protected, canonical)
		}
	}
	return protected, nil
}

func (scope fileScope) check(relative string) string {
	if code := safePath(relative, scope.administrator); code != "" || !scope.full {
		return code
	}
	absolute := "/" + relative
	trees := protectedTrees
	if scope.administrator {
		trees = administratorProtectedTrees
	}
	for _, tree := range trees {
		if atOrBelow(absolute, tree) {
			return forbidden
		}
	}
	for _, name := range scope.protected {
		if atOrBelow(absolute, name) {
			return forbidden
		}
	}
	for _, component := range strings.Split(relative, "/") {
		if scope.administrator && strings.HasPrefix(component, ".vpshub-") {
			return forbidden
		}
		switch strings.ToLower(component) {
		case ".bash_history", ".bash_profile", ".bashrc", ".enrollment.lock", ".git-credentials", ".htpasswd", ".pam_environment", ".password-store", ".profile", ".pypirc", ".vault-token", ".zshenv", ".zshrc",
			"authorized_keys", "credentials", "gcloud", "gshadow", "passwd", "secrets", "shadow", "sudoers", "sudoers.d":
			return forbidden
		}
		switch strings.ToLower(path.Ext(component)) {
		case ".age", ".jks", ".kdbx", ".p12", ".pfx", ".ppk":
			return forbidden
		}
	}
	return ""
}

type fileMount struct {
	device string
	root   string
	target string
	kind   string
}

var unescapeMount = strings.NewReplacer("\\040", " ", "\\011", "\t", "\\012", "\n", "\\134", "\\")
var errMountTableLimit = errors.New("mount table exceeds budget")

func mountTable(input io.Reader) (map[uint64]fileMount, map[string]int, error) {
	mounts := make(map[uint64]fileMount)
	devices := make(map[string]int)
	bounded := &io.LimitedReader{R: input, N: 1024*1024 + 1}
	rows := bufio.NewScanner(bounded)
	for rows.Scan() {
		left, right, ok := strings.Cut(rows.Text(), " - ")
		fields, info := strings.Fields(left), strings.Fields(right)
		if len(mounts) >= 4096 {
			return nil, nil, errMountTableLimit
		}
		if !ok || len(fields) < 6 || len(info) < 3 {
			return nil, nil, unix.EINVAL
		}
		id, err := strconv.ParseUint(fields[0], 10, 64)
		if err != nil {
			return nil, nil, err
		}
		mounts[id] = fileMount{fields[2], unescapeMount.Replace(fields[3]), unescapeMount.Replace(fields[4]), info[0]}
		devices[fields[2]]++
	}
	if bounded.N == 0 {
		return nil, nil, errMountTableLimit
	}
	return mounts, devices, rows.Err()
}

func (scope fileScope) permitsMount(parentID, currentID uint64, absolute string) bool {
	if parentID == currentID {
		return true
	}
	current, ok := scope.mounts[currentID]
	parent, parentOK := scope.mounts[parentID]
	if !ok || !parentOK || current.target != absolute || !atOrBelow(absolute, parent.target) {
		return false
	}
	if current.device == parent.device {
		// systemd can remount a subtree in place. Keep that path within the same backing tree.
		relative, err := filepath.Rel(parent.target, absolute)
		return err == nil && current.kind == parent.kind && current.root == path.Join(parent.root, relative)
	}
	if current.root != "/" || scope.devices[current.device] != 1 {
		return false
	}
	switch current.kind {
	case "ext2", "ext3", "ext4", "xfs", "btrfs", "f2fs", "zfs", "tmpfs":
		return true
	}
	return false
}

func mountStat(fd int) (unix.Statx_t, error) {
	var stat unix.Statx_t
	err := unix.Statx(fd, "", unix.AT_EMPTY_PATH|unix.AT_SYMLINK_NOFOLLOW, unix.STATX_MNT_ID, &stat)
	if err == nil && stat.Mask&unix.STATX_MNT_ID == 0 {
		err = unix.EOPNOTSUPP
	}
	return stat, err
}

func (scope fileScope) checkMountStep(parent, next int, absolute string) error {
	from, parentErr := mountStat(parent)
	if parentErr != nil {
		return syscallStage{"mount_parent_statx", parentErr}
	}
	to, nextErr := mountStat(next)
	if nextErr != nil {
		return syscallStage{"mount_target_statx", nextErr}
	}
	if from.Mnt_id == to.Mnt_id {
		return nil
	}
	device := strconv.FormatUint(uint64(to.Dev_major), 10) + ":" + strconv.FormatUint(uint64(to.Dev_minor), 10)
	if scope.mounts[to.Mnt_id].device != device || !scope.permitsMount(from.Mnt_id, to.Mnt_id, absolute) {
		return syscallStage{"mount_policy", unix.EXDEV}
	}
	return nil
}

func (scope *fileScope) loadMounts() error {
	if scope.mounts != nil || scope.mountErr != nil {
		return scope.mountErr
	}
	info, err := os.Open("/proc/self/mountinfo")
	if err != nil {
		scope.mountErr = syscallStage{"mountinfo_open", err}
		return scope.mountErr
	}
	defer info.Close()
	scope.mounts, scope.devices, err = mountTable(info)
	if err != nil {
		scope.mountErr = syscallStage{"mountinfo_parse", err}
	}
	return scope.mountErr
}

func (scope *fileScope) open(parent int, base, relative string, flags, mode uint64) (int, error) {
	if scope.useOpenat {
		return scope.openByComponent(parent, base, relative, flags, mode)
	}
	start, err := open(parent, relative, flags, mode)
	if !scope.full || relative == "" || relative == "." || !errors.Is(err, unix.EXDEV) {
		return start, err
	}
	// The restricted open proves ordinary lookups stay on the starting mount.
	// Root and same-mount access remain independent of procfs and statx.
	if err := scope.loadMounts(); err != nil {
		return -1, err
	}
	parts := strings.Split(relative, "/")
	fd := parent
	for index, name := range parts {
		leaf := index == len(parts)-1
		probeFlags := uint64(unix.O_PATH | unix.O_NOFOLLOW | unix.O_CLOEXEC)
		if !leaf || flags&unix.O_DIRECTORY != 0 {
			probeFlags |= unix.O_DIRECTORY
		}
		// Resolve each step as O_PATH first. It cannot invoke a device or FIFO open.
		next, err := unix.Openat2(fd, name, &unix.OpenHow{Flags: probeFlags, Resolve: confined &^ unix.RESOLVE_NO_XDEV})
		if err == nil {
			err = scope.checkMountStep(fd, next, path.Join("/", base, strings.Join(parts[:index+1], "/")))
			if err != nil {
				unix.Close(next)
			}
		}
		if fd != parent {
			unix.Close(fd)
		}
		if err != nil {
			return -1, err
		}
		if !leaf || flags&unix.O_PATH != 0 {
			fd = next
			continue
		}
		// Only directories are opened with data access here. The already validated fd
		// anchors the lookup, with another kernel check for directory type.
		opened, err := open(next, ".", flags|unix.O_DIRECTORY, mode)
		unix.Close(next)
		return opened, err
	}
	return fd, nil
}

func (scope *fileScope) openRoot(name string) (int, error) {
	scope.rootPath = name
	flags := unix.O_PATH | unix.O_DIRECTORY | unix.O_CLOEXEC
	fd, err := unix.Openat2(unix.AT_FDCWD, name, &unix.OpenHow{
		Flags: uint64(flags), Resolve: unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_MAGICLINKS,
	})
	if !errors.Is(err, unix.ENOSYS) {
		return fd, err
	}
	scope.useOpenat = true
	fd, err = unix.Open("/", flags|unix.O_NOFOLLOW, 0)
	if err != nil {
		return -1, syscallStage{"workspace_anchor_openat", err}
	}
	// This path is chosen in the local policy. It may intentionally select a mounted workspace.
	if name != "/" {
		for _, component := range strings.Split(strings.TrimPrefix(name, "/"), "/") {
			next, openErr := unix.Openat(fd, component, flags|unix.O_NOFOLLOW, 0)
			unix.Close(fd)
			if openErr != nil {
				return -1, syscallStage{"workspace_root_openat", openErr}
			}
			fd = next
		}
	}
	if err := verifyDescriptorPath(fd, name); err != nil {
		unix.Close(fd)
		return -1, err
	}
	return fd, nil
}

func verifyDescriptorPath(fd int, expected string) error {
	actual, err := os.Readlink("/proc/self/fd/" + strconv.Itoa(fd))
	if err != nil {
		return syscallStage{"descriptor_path", err}
	}
	if actual != expected {
		return syscallStage{"descriptor_moved", unix.EXDEV}
	}
	return nil
}

func (scope *fileScope) openByComponent(parent int, base, relative string, flags, mode uint64) (int, error) {
	// The only non-segment lookup is "." on an existing descriptor. Every
	// request segment is checked before opening it with O_NOFOLLOW.
	expected := path.Join(scope.rootPath, base)
	if err := verifyDescriptorPath(parent, expected); err != nil {
		return -1, err
	}
	if relative == "" || relative == "." {
		fd, err := unix.Openat(parent, ".", int(flags)|unix.O_CLOEXEC|unix.O_NOFOLLOW, uint32(mode))
		if err != nil {
			return -1, err
		}
		if flags&unix.O_TMPFILE != unix.O_TMPFILE {
			if err := verifyDescriptorPath(fd, expected); err != nil {
				unix.Close(fd)
				return -1, err
			}
		}
		return fd, nil
	}
	if code := safePath(relative, scope.administrator); code != "" {
		return -1, unix.EACCES
	}

	parts := strings.Split(relative, "/")
	current := parent
	for index, segment := range parts {
		leaf := index == len(parts)-1
		probeFlags := unix.O_PATH | unix.O_NOFOLLOW | unix.O_CLOEXEC
		if !leaf || flags&unix.O_DIRECTORY != 0 {
			probeFlags |= unix.O_DIRECTORY
		}
		next, err := unix.Openat(current, segment, probeFlags, 0)
		expected = path.Join(expected, segment)
		if err == nil {
			err = scope.checkOpenatStep(current, next, expected)
			if err != nil {
				unix.Close(next)
			}
		}
		if current != parent {
			unix.Close(current)
		}
		if err != nil {
			return -1, err
		}
		current = next
	}
	if err := verifyDescriptorPath(current, expected); err != nil {
		unix.Close(current)
		return -1, err
	}
	if flags&unix.O_PATH != 0 {
		return current, nil
	}
	defer unix.Close(current)
	// Only an already verified directory is reopened for reading.
	fd, err := unix.Openat(current, ".", int(flags)|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, uint32(mode))
	if err == nil {
		err = verifyDescriptorPath(fd, expected)
		if err != nil {
			unix.Close(fd)
		}
	}
	return fd, err
}

func (scope *fileScope) checkOpenatStep(parent, child int, expected string) error {
	from, err := mountStat(parent)
	if err != nil {
		return syscallStage{"mount_parent_statx", err}
	}
	to, err := mountStat(child)
	if err != nil {
		return syscallStage{"mount_target_statx", err}
	}
	if from.Mnt_id == to.Mnt_id {
		return nil
	}
	if !scope.full {
		return syscallStage{"mount_policy", unix.EXDEV}
	}
	if err := scope.loadMounts(); err != nil {
		return err
	}
	return scope.checkMountStep(parent, child, expected)
}

func privateKeyContent(data []byte) bool {
	for _, marker := range []string{"PRIVATE KEY-----", "PUTTY-USER-KEY-FILE-", "AGE-SECRET-KEY-1"} {
		for index := 0; index+len(marker) <= len(data); index++ {
			if (data[index] == marker[0] || data[index] == marker[0]+'a'-'A') &&
				strings.EqualFold(string(data[index:index+len(marker)]), marker) {
				return true
			}
		}
	}
	return false
}
