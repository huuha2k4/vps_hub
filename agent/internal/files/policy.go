package files

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/sys/unix"
)

const maxPreview = 256 * 1024
const maxDirectoryEntries = 12_000

const (
	invalid     = "FILE_INVALID_PATH"
	forbidden   = "FILE_FORBIDDEN"
	unavailable = "FILE_UNAVAILABLE"
)

var rootID = regexp.MustCompile(`^[a-z][a-z0-9-]{0,31}$`)

type Root struct {
	ID   string `json:"id"`
	Mode string `json:"mode"`
	Path string `json:"path"`
}

type policy struct {
	Roots          []Root `json:"roots"`
	PreviewBytes   int    `json:"previewBytes"`
	FullFilesystem bool   `json:"fullFilesystem"`
}

type request struct {
	Root        string   `json:"root"`
	Path        string   `json:"path"`
	Page        int      `json:"page"`
	Limit       int      `json:"limit"`
	Search      string   `json:"search"`
	Hidden      bool     `json:"hidden"`
	Sort        string   `json:"sort"`
	Name        string   `json:"name"`
	Content     string   `json:"content"`
	Revision    string   `json:"revision"`
	Destination string   `json:"destination"`
	Paths       []string `json:"paths"`
	Format      string   `json:"format"`
	URL         string   `json:"url"`
	Size        int64    `json:"size"`
	Checksum    string   `json:"checksum"`
	Conflict    string   `json:"conflict"`
}

func IsAction(action string) bool {
	switch action {
	case "FILE_ROOTS", "FILE_LIST", "FILE_STAT", "FILE_READ", "DIRECTORY_CREATE", "FILE_CREATE",
		"FILE_EDIT", "FILE_SAVE", "FILE_RENAME", "FILE_COPY", "FILE_MOVE", "FILE_DUPLICATE", "FILE_DELETE",
		"FILE_ARCHIVE_CREATE", "FILE_ARCHIVE_EXTRACT", "FILE_IMPORT_R2", "FILE_EXPORT_R2":
		return true
	}
	return false
}

func IsWrite(action string) bool {
	switch action {
	case "DIRECTORY_CREATE", "FILE_CREATE", "FILE_SAVE", "FILE_RENAME", "FILE_COPY", "FILE_MOVE", "FILE_DUPLICATE", "FILE_DELETE",
		"FILE_ARCHIVE_CREATE", "FILE_ARCHIVE_EXTRACT", "FILE_IMPORT_R2":
		return true
	}
	return false
}

func decode(data []byte, value any) bool {
	reader := json.NewDecoder(bytes.NewReader(data))
	reader.DisallowUnknownFields()
	if reader.Decode(value) != nil {
		return false
	}
	var extra any
	return errors.Is(reader.Decode(&extra), io.EOF)
}

func safeName(name string) bool {
	return name != "" && name != "." && name != ".." && len(name) <= 255 && utf8.ValidString(name) &&
		!strings.ContainsAny(name, "/\\") && strings.IndexFunc(name, unicode.IsControl) == -1
}

func dotenvName(name string) bool {
	lower := strings.ToLower(name)
	return lower == ".env" || (strings.HasPrefix(lower, ".env.") && lower != ".env.example")
}

func sensitive(name string, administrator bool) bool {
	lower := strings.ToLower(name)
	switch lower {
	case ".ssh", ".aws", ".gnupg", ".kube", ".docker", ".git", ".netrc", ".npmrc", "identity.json", "mqtt.json", "agent.env":
		return true
	}
	return strings.HasPrefix(lower, stagePrefix) || (!administrator && dotenvName(lower)) ||
		strings.HasSuffix(lower, ".key") || strings.HasSuffix(lower, ".pem") || strings.HasPrefix(lower, "id_rsa") || strings.HasPrefix(lower, "id_ed25519")
}

func safePath(relative string, administrator bool) string {
	if relative == "" {
		return ""
	}
	parts := strings.Split(relative, "/")
	if len(relative) > 1024 || len(parts) > 32 {
		return invalid
	}
	for _, part := range parts {
		if !safeName(part) {
			return invalid
		}
		if sensitive(part, administrator) {
			return forbidden
		}
	}
	return ""
}

func allowedRoot(name string) bool {
	if !path.IsAbs(name) || name != path.Clean(name) || name == "/" || safePath(strings.TrimPrefix(name, "/"), false) != "" {
		return false
	}
	for _, blocked := range []string{"/etc", "/proc", "/sys", "/dev", "/run", "/root", "/var/lib/vpshub-agent", "/usr/local/bin"} {
		if name == blocked || strings.HasPrefix(name, blocked+"/") || strings.HasPrefix(blocked, name+"/") {
			return false
		}
	}
	return true
}

func policyFilename() string {
	name := os.Getenv("VPSHUB_FILE_ROOTS_FILE")
	if name == "" {
		name = "/etc/vpshub-agent/file-roots.json"
	}
	return name
}

func loadPolicy(diagnostic *Diagnostic, administrator bool) (policy, string) {
	if administrator {
		if os.Geteuid() != 0 {
			return policy{}, forbidden
		}
		return policy{FullFilesystem: true, PreviewBytes: maxPreview,
			Roots: []Root{{ID: "filesystem", Path: "/", Mode: "READ_WRITE"}}}, ""
	}
	name := policyFilename()
	fd, err := unix.Open(name, unix.O_RDONLY|unix.O_CLOEXEC|unix.O_NOFOLLOW|unix.O_NONBLOCK, 0)
	if errors.Is(err, unix.ENOENT) {
		return policy{}, ""
	}
	if err != nil {
		diagnostic.note("policy_open", err)
		return policy{}, unavailable
	}
	file := os.NewFile(uintptr(fd), "policy")
	defer file.Close()
	var stat unix.Stat_t
	if err := unix.Fstat(fd, &stat); err != nil {
		diagnostic.note("policy_stat", err)
		return policy{}, unavailable
	}
	if stat.Uid != 0 || stat.Mode&022 != 0 || stat.Mode&unix.S_IFMT != unix.S_IFREG || stat.Size > 16*1024 {
		diagnostic.note("policy_file_permissions_or_type", nil)
		return policy{}, unavailable
	}
	data, err := io.ReadAll(io.LimitReader(file, 16*1024+1))
	if err != nil {
		diagnostic.note("policy_read", err)
		return policy{}, unavailable
	}
	var parsed policy
	if len(data) > 16*1024 || !decode(data, &parsed) || len(parsed.Roots) > 8 || parsed.PreviewBytes < 0 || parsed.PreviewBytes > maxPreview {
		diagnostic.note("policy_format", nil)
		return policy{}, unavailable
	}
	ids := make(map[string]bool)
	for _, root := range parsed.Roots {
		if !rootID.MatchString(root.ID) || ids[root.ID] || !allowedRoot(root.Path) || (root.Mode != "READ_ONLY" && root.Mode != "READ_WRITE") {
			diagnostic.note("policy_workspace", nil)
			return policy{}, unavailable
		}
		ids[root.ID] = true
	}
	if parsed.PreviewBytes == 0 {
		parsed.PreviewBytes = maxPreview
	}
	if parsed.FullFilesystem {
		parsed.Roots = []Root{{ID: "filesystem", Path: "/", Mode: "READ_WRITE"}}
	}
	return parsed, ""
}

func FilesystemScope(administrator bool) string {
	p, code := loadPolicy(nil, administrator)
	switch {
	case code != "" || len(p.Roots) == 0:
		return "UNAVAILABLE"
	case administrator:
		return "HOST"
	case p.FullFilesystem:
		return "SANDBOXED_HOST"
	default:
		return "WORKSPACES"
	}
}
