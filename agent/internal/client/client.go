package client

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"vpshub/agent/internal/config"
)

var (
	ErrUnauthorized = errors.New("agent authorization rejected")
	ErrConflict     = errors.New("task lease rejected")
	ErrRejected     = errors.New("agent request rejected")
	ErrUnavailable  = errors.New("backend unavailable")
	taskID          = regexp.MustCompile("^[a-fA-F0-9-]{36}$")
)

type Client struct {
	base    string
	http    *http.Client
	Version string
}

type Task struct {
	ID             string          `json:"id"`
	Action         string          `json:"action"`
	Payload        json.RawMessage `json:"payload"`
	TimeoutSeconds int             `json:"timeoutSeconds"`
	LeaseToken     string          `json:"leaseToken"`
	LeaseExpiresAt time.Time       `json:"leaseExpiresAt"`
}

type PollReply struct {
	Task                 *Task  `json:"task"`
	PollIntervalSeconds  int    `json:"pollIntervalSeconds"`
	NextPollAfterSeconds int    `json:"nextPollAfterSeconds"`
	Mode                 string `json:"mode"`
}

type MQTTConfig struct {
	WakeMinIntervalSeconds int    `json:"wakeMinIntervalSeconds"`
	BrokerURL              string `json:"brokerUrl"`
	ClientID               string `json:"clientId"`
	Username               string `json:"username"`
	Password               string `json:"password"`
	Topic                  string `json:"topic"`
	KeepaliveSeconds       int    `json:"keepaliveSeconds"`
	ReconcileSeconds       int    `json:"reconcileSeconds"`
	FallbackSeconds        int    `json:"fallbackSeconds"`
}

func (reply PollReply) Delay() time.Duration {
	seconds := reply.NextPollAfterSeconds
	if seconds < 2 || seconds > 600 {
		seconds = reply.PollIntervalSeconds
	}
	return time.Duration(seconds) * time.Second
}

type RetryError struct{ After time.Duration }

func (err RetryError) Error() string { return ErrUnavailable.Error() }
func (err RetryError) Unwrap() error { return ErrUnavailable }

type Result struct {
	FileStage  string `json:"-"`
	FileCause  string `json:"-"`
	FileTask   bool   `json:"-"`
	LeaseToken string `json:"leaseToken"`
	Status     string `json:"status"`
	Result     any    `json:"result,omitempty"`
	ErrorCode  string `json:"errorCode,omitempty"`
}

func New(base string) (*Client, error) {
	return newClient(base, nil)
}

func newClient(base string, transport http.RoundTripper) (*Client, error) {
	u, err := url.Parse(base)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" ||
		u.Fragment != "" || u.Opaque != "" || (u.Path != "" && u.Path != "/" && u.Path != "/api" && u.Path != "/api/") {
		return nil, errors.New("backend must be an HTTPS origin or its /api path")
	}
	u.Path = "/api/agent"
	u.RawPath = ""
	return &Client{base: u.String(), http: &http.Client{
		Timeout:       12 * time.Second,
		Transport:     transport,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}, nil
}

func (c *Client) Register(ctx context.Context, token, version string) (config.Identity, error) {
	var identity config.Identity
	err := c.post(ctx, "/register", "", map[string]string{"registrationToken": token, "version": version}, &identity)
	return identity, err
}

func (c *Client) Poll(ctx context.Context, credential string) (PollReply, error) {
	return c.pollWith(ctx, credential, c.presence())
}

func (c *Client) Claim(ctx context.Context, credential string) (PollReply, error) {
	body := map[string]string{"mode": "claim"}
	if c.Version != "" {
		body["version"] = c.Version
	}
	return c.pollWith(ctx, credential, body)
}

func (c *Client) MQTT(ctx context.Context, credential string) (MQTTConfig, error) {
	var settings MQTTConfig
	err := c.post(ctx, "/mqtt-credentials", credential, c.presence(), &settings)
	return settings, err
}

func (c *Client) pollWith(ctx context.Context, credential string, body any) (PollReply, error) {
	var reply PollReply
	err := c.post(ctx, "/tasks/poll", credential, body, &reply)
	if err == nil && (reply.PollIntervalSeconds < 5 || reply.PollIntervalSeconds > 600 ||
		(reply.Task != nil && (!taskID.MatchString(reply.Task.ID) || !taskID.MatchString(reply.Task.LeaseToken) ||
			reply.Task.TimeoutSeconds < 1 || reply.Task.TimeoutSeconds > maxTaskSeconds(reply.Task.Action) || reply.Task.LeaseExpiresAt.IsZero()))) {
		return PollReply{}, ErrRejected
	}
	return reply, err
}

func maxTaskSeconds(action string) int {
	switch action {
	case "FILE_ARCHIVE_CREATE", "FILE_ARCHIVE_EXTRACT", "FILE_IMPORT_R2", "FILE_EXPORT_R2", "DOCKER_READ", "DOCKER_WRITE":
		return 900
	default:
		return 60
	}
}

func (c *Client) Submit(ctx context.Context, credential, id string, result Result) error {
	if !taskID.MatchString(id) {
		return ErrRejected
	}
	if result.FileTask {
		return c.post(ctx, "/file-tasks/"+id+"/result", credential, result, nil)
	}
	return c.post(ctx, "/tasks/"+id+"/result", credential, result, nil)
}

func (c *Client) Revoke(ctx context.Context, credential string) error {
	return c.post(ctx, "/revoke", credential, nil, nil)
}

func (c *Client) Heartbeat(ctx context.Context, credential string) error {
	return c.post(ctx, "/heartbeat", credential, c.presence(), nil)
}

func (c *Client) FileControl(ctx context.Context, credential, taskID, lease string) (bool, error) {
	return c.DockerControl(ctx, credential, taskID, lease, nil)
}

func (c *Client) DockerControl(ctx context.Context, credential, taskID, lease string, progress any) (bool, error) {
	var control struct {
		Cancel bool `json:"cancel"`
	}
	body := map[string]any{"leaseToken": lease}
	if progress != nil {
		body["progress"] = progress
	}
	err := c.post(ctx, "/file-tasks/"+taskID+"/control", credential, body, &control)
	return control.Cancel, err
}

func (c *Client) Startup(ctx context.Context, credential string) error {
	return c.post(ctx, "/heartbeat", credential, map[string]any{"version": c.Version, "startup": true}, nil)
}

type Permissions struct {
	Mode       string `json:"mode"`
	User       string `json:"user"`
	UID        int    `json:"uid"`
	Filesystem string `json:"filesystem"`
}

func (c *Client) StartupWithPermissions(ctx context.Context, credential string, permissions Permissions) error {
	err := c.post(ctx, "/heartbeat", credential, map[string]any{"version": c.Version, "startup": true, "permissions": permissions}, nil)
	if errors.Is(err, ErrRejected) {
		return c.Startup(ctx, credential)
	}
	return err
}

func (c *Client) presence() any {
	if c.Version == "" {
		return nil
	}
	return map[string]string{"version": c.Version}
}

func (c *Client) post(ctx context.Context, path, credential string, payload any, response any) error {
	var body io.Reader
	if payload != nil {
		data, err := json.Marshal(payload)
		limit := 15 * 1024
		if strings.HasPrefix(path, "/file-tasks/") {
			limit = 2 * 1024 * 1024
		}
		if err != nil || len(data) > limit {
			return ErrRejected
		}
		body = bytes.NewReader(data)
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, c.base+path, body)
	if err != nil {
		return ErrRejected
	}
	if payload != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	if credential != "" {
		request.Header.Set("Authorization", "Bearer "+credential)
	}
	reply, err := c.http.Do(request)
	if err != nil {
		return ErrUnavailable
	}
	defer reply.Body.Close()
	switch {
	case reply.StatusCode == 401 || reply.StatusCode == 403:
		return ErrUnauthorized
	case reply.StatusCode == 409:
		return ErrConflict
	case reply.StatusCode == 429 || reply.StatusCode >= 500:
		if seconds, err := strconv.Atoi(reply.Header.Get("Retry-After")); err == nil && seconds > 0 {
			return RetryError{After: time.Duration(min(seconds, 600)) * time.Second}
		}
		return ErrUnavailable
	case reply.StatusCode < 200 || reply.StatusCode >= 300:
		return ErrRejected
	}
	if !strings.HasPrefix(reply.Header.Get("Content-Type"), "application/json") {
		return ErrRejected
	}
	limit := 24 * 1024
	if path == "/tasks/poll" {
		limit = 512 * 1024
	}
	data, err := io.ReadAll(io.LimitReader(reply.Body, int64(limit)+1))
	if err != nil || len(data) > limit {
		return ErrUnavailable
	}
	var envelope struct {
		Success bool            `json:"success"`
		Data    json.RawMessage `json:"data"`
	}
	if json.Unmarshal(data, &envelope) != nil || !envelope.Success || len(envelope.Data) == 0 {
		return ErrRejected
	}
	if response != nil && json.Unmarshal(envelope.Data, response) != nil {
		return ErrRejected
	}
	return nil
}
