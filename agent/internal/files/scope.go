package files

import (
	"bufio"
	"io"
	"path"
	"path/filepath"
	"strconv"
	"strings"

	"golang.org/x/sys/unix"
)

type fileScope struct {
	root      int
	full      bool
	mounts    map[uint64]fileMount
	devices   map[string]int
	protected []string
}

var protectedTrees = []string{
	"/boot", "/dev", "/etc", "/proc", "/root", "/run", "/sys",
	"/var/lib/vpshub-agent", "/var/lib/private", "/var/lib/docker", "/var/lib/containerd",
	"/var/lib/containers", "/var/lib/kubelet", "/var/lib/systemd", "/var/backups", "/var/log", "/var/spool", "/usr/local/bin",
}

func atOrBelow(name, tree string) bool {
	return name == tree || tree == "/" || strings.HasPrefix(name, tree+"/")
}

func protectedPaths(statePath string) ([]string, error) {
	names := []string{policyFilename(), statePath}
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
	if code := safePath(relative); code != "" || !scope.full {
		return code
	}
	absolute := "/" + relative
	for _, tree := range protectedTrees {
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
		switch strings.ToLower(component) {
		case ".bash_profile", ".bashrc", ".enrollment.lock", ".git-credentials", ".htpasswd", ".pam_environment", ".password-store", ".profile", ".pypirc", ".vault-token", ".zshenv", ".zshrc",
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

func mountTable(input io.Reader) (map[uint64]fileMount, map[string]int, error) {
	mounts := make(map[uint64]fileMount)
	devices := make(map[string]int)
	bounded := &io.LimitedReader{R: input, N: 1024*1024 + 1}
	rows := bufio.NewScanner(bounded)
	for rows.Scan() {
		left, right, ok := strings.Cut(rows.Text(), " - ")
		fields, info := strings.Fields(left), strings.Fields(right)
		if !ok || len(fields) < 6 || len(info) < 3 || len(mounts) >= 4096 {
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
		return nil, nil, unix.EINVAL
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

func (scope fileScope) permitsStep(parent, next int, absolute string) bool {
	from, parentErr := mountStat(parent)
	to, nextErr := mountStat(next)
	if parentErr != nil || nextErr != nil {
		return false
	}
	if from.Mnt_id == to.Mnt_id {
		return true
	}
	device := strconv.FormatUint(uint64(to.Dev_major), 10) + ":" + strconv.FormatUint(uint64(to.Dev_minor), 10)
	return scope.mounts[to.Mnt_id].device == device && scope.permitsMount(from.Mnt_id, to.Mnt_id, absolute)
}

func (scope fileScope) open(parent int, base, relative string, flags, mode uint64) (int, error) {
	if !scope.full || relative == "." {
		return open(parent, relative, flags, mode)
	}
	if relative == "" {
		relative = "."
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
		if err == nil && !scope.permitsStep(fd, next, path.Join("/", base, strings.Join(parts[:index+1], "/"))) {
			unix.Close(next)
			err = unix.EXDEV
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

func privateKeyContent(data []byte) bool {
	text := strings.ToUpper(string(data))
	for _, marker := range []string{"PRIVATE KEY-----", "PUTTY-USER-KEY-FILE-", "AGE-SECRET-KEY-1"} {
		if strings.Contains(text, marker) {
			return true
		}
	}
	return false
}
