package dockermgr

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

const socketPath = "/run/docker.sock"
const bodyLimit = 12 * 1024 * 1024

type fault string

func (e fault) Error() string { return string(e) }

const (
	invalid     = fault("DOCKER_INVALID")
	forbidden   = fault("DOCKER_FORBIDDEN")
	unavailable = fault("DOCKER_UNAVAILABLE")
	conflict    = fault("DOCKER_CONFLICT")
	notFound    = fault("DOCKER_NOT_FOUND")
	tooLarge    = fault("DOCKER_LIMIT")
)

type object = map[string]any
type engine struct {
	client        *http.Client
	prefix        string
	statePath     string
	administrator bool
}
type request struct {
	Operation string          `json:"operation"`
	Kind      string          `json:"kind,omitempty"`
	ID        string          `json:"id,omitempty"`
	IDs       []string        `json:"ids,omitempty"`
	Search    string          `json:"search,omitempty"`
	State     string          `json:"state,omitempty"`
	Sort      string          `json:"sort,omitempty"`
	Page      int             `json:"page,omitempty"`
	Limit     int             `json:"limit,omitempty"`
	Tail      int             `json:"tail,omitempty"`
	Since     string          `json:"since,omitempty"`
	Name      string          `json:"name,omitempty"`
	Image     string          `json:"image,omitempty"`
	Network   string          `json:"network,omitempty"`
	Confirm   bool            `json:"confirm,omitempty"`
	Config    json.RawMessage `json:"config,omitempty"`
}

func IsTask(action string) bool { return action == "DOCKER_READ" || action == "DOCKER_WRITE" }

func decode(data []byte, value any) bool {
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	return decoder.Decode(value) == nil && decoder.Decode(new(any)) == io.EOF
}

func openEngine(socket string) *engine {
	dialer := net.Dialer{Timeout: 3 * time.Second}
	return &engine{client: &http.Client{
		Transport: &http.Transport{
			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
				return dialer.DialContext(ctx, "unix", socket)
			},
			IdleConnTimeout: 10 * time.Second, ResponseHeaderTimeout: 15 * time.Second,
		},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
}

func (e *engine) response(ctx context.Context, method, path string, params url.Values, body any) (*http.Response, error) {
	var reader io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return nil, invalid
		}
		reader = bytes.NewReader(raw)
	}
	target := "http://docker" + e.prefix + path
	if len(params) > 0 {
		target += "?" + params.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, method, target, reader)
	if err != nil {
		return nil, invalid
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := e.client.Do(req)
	if err != nil {
		if errors.Is(err, os.ErrPermission) {
			return nil, forbidden
		}
		return nil, unavailable
	}
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		return resp, nil
	}
	resp.Body.Close()
	switch resp.StatusCode {
	case 400, 422:
		return nil, invalid
	case 401, 403:
		return nil, forbidden
	case 404:
		return nil, notFound
	case 409, 304:
		return nil, conflict
	default:
		return nil, unavailable
	}
}

func (e *engine) json(ctx context.Context, method, path string, params url.Values, body, out any) error {
	resp, err := e.response(ctx, method, path, params, body)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if out == nil {
		return nil
	}
	limit := &io.LimitedReader{R: resp.Body, N: bodyLimit + 1}
	decoder := json.NewDecoder(limit)
	if decoder.Decode(out) != nil {
		if limit.N <= 0 {
			return tooLarge
		}
		return unavailable
	}
	return nil
}

func versionParts(version string) (int, int) {
	major, minor, ok := strings.Cut(version, ".")
	if !ok {
		return 0, 0
	}
	x, _ := strconv.Atoi(major)
	y, _ := strconv.Atoi(minor)
	return x, y
}
func (e *engine) negotiate(ctx context.Context) (object, error) {
	var metadata object
	if err := e.json(ctx, http.MethodGet, "/version", nil, nil, &metadata); err != nil {
		return nil, err
	}
	major, minor := versionParts(str(metadata["ApiVersion"]))
	minMajor, minMinor := versionParts(str(metadata["MinAPIVersion"]))
	if major != 1 || minor < 41 || minMajor > 1 || minMajor == 1 && minMinor > 49 {
		return nil, fault("DOCKER_INCOMPATIBLE")
	}
	e.prefix = "/v1." + strconv.Itoa(min(minor, 49))
	return metadata, nil
}
func str(value any) string     { text, _ := value.(string); return text }
func obj(value any) object     { b, _ := value.(map[string]any); return b }
func rows(value any) []any     { a, _ := value.([]any); return a }
func boolValue(value any) bool { v, _ := value.(bool); return v }

func copyFields(value object, fields ...string) object {
	out := object{}
	for _, key := range fields {
		if v, ok := value[key]; ok {
			out[key] = v
		}
	}
	return out
}
func query(values ...string) url.Values {
	q := url.Values{}
	for i := 0; i < len(values); i += 2 {
		q.Set(values[i], values[i+1])
	}
	return q
}

func trustedCommand(ctx context.Context, candidate string, args ...string) *exec.Cmd {
	// Use executable paths and a minimal environment chosen by Agent.
	cmd := exec.CommandContext(ctx, candidate, args...)
	cmd.Env = []string{"PATH=/usr/sbin:/usr/bin:/sbin:/bin", "LANG=C", "HOME=/", "DOCKER_CONFIG=/nonexistent", "DOCKER_HOST=unix://" + socketPath}
	return cmd
}

func Execute(ctx context.Context, action string, data []byte, administrator bool) (any, string) {
	return ExecuteWithState(ctx, action, data, administrator, "")
}

func ExecuteWithState(ctx context.Context, action string, data []byte, administrator bool, statePath string) (any, string) {
	var input request
	if len(data) > 64*1024 || !decode(data, &input) || !validRequest(input, action) {
		return nil, string(invalid)
	}
	if strings.HasPrefix(input.Operation, "daemon-") {
		return result(daemon(ctx, input, administrator))
	}
	e := openEngine(socketPath)
	e.statePath, e.administrator = statePath, administrator
	defer e.client.CloseIdleConnections()
	session, cancel := context.WithTimeout(ctx, 5*time.Second)
	version, err := e.negotiate(session)
	cancel()
	if input.Operation == "overview" {
		return result(overview(ctx, e, version, err))
	}
	if err != nil {
		return result(nil, err)
	}
	if composeWithSource(input.Operation) {
		return result(e.compose(ctx, input, administrator, statePath))
	}
	return result(e.run(ctx, input, administrator))
}
func result(data any, err error) (any, string) {
	if err == nil {
		return data, ""
	}
	var code fault
	if errors.As(err, &code) {
		return nil, string(code)
	}
	return nil, string(unavailable)
}
