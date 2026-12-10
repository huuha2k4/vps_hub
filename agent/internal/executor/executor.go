package executor

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"vpshub/agent/internal/client"
	"vpshub/agent/internal/collector"
	"vpshub/agent/internal/dockermgr"
	"vpshub/agent/internal/files"
)

type Handler func(context.Context) (any, error)

type Spec struct {
	Timeout time.Duration
	Run     Handler
}

type Executor struct {
	handlers      map[string]Spec
	statePath     string
	administrator bool
}

func New(version, statePath string) Executor {
	return NewWithPrivilege(version, statePath, false)
}

func NewWithPrivilege(version, statePath string, administrator bool) Executor {
	return Executor{statePath: statePath, administrator: administrator, handlers: map[string]Spec{
		"SYSTEM_INFO": {15 * time.Second, func(ctx context.Context) (any, error) {
			result, err := collector.SystemInfo(ctx)
			if err != nil {
				return nil, err
			}
			result.(map[string]any)["agentVersion"] = version
			return result, nil
		}},
		"GET_METRICS":     {15 * time.Second, collector.Metrics},
		"LIST_PROCESSES":  {15 * time.Second, collector.Processes},
		"LIST_PORTS":      {15 * time.Second, collector.Ports},
		"DETECT_SOFTWARE": {35 * time.Second, collector.Software},
	}}
}

func (e Executor) Execute(parent context.Context, task client.Task) client.Result {
	result := client.Result{LeaseToken: task.LeaseToken, Status: "FAILED"}
	if dockermgr.IsTask(task.Action) {
		result.FileTask = true
		if task.TimeoutSeconds < 1 || task.TimeoutSeconds > 900 {
			result.ErrorCode = "INVALID_PAYLOAD"
			return result
		}
		ctx, cancel := context.WithTimeout(parent, time.Duration(task.TimeoutSeconds)*time.Second)
		defer cancel()
		data, code := dockermgr.ExecuteWithState(ctx, task.Action, task.Payload, e.administrator, e.statePath)
		if ctx.Err() != nil && code != "" {
			switch {
			case task.Action == "DOCKER_WRITE":
				code = "DOCKER_OUTCOME_UNKNOWN"
			case errors.Is(parent.Err(), context.Canceled):
				result.Status, code = "CANCELLED", "FILE_TASK_CANCELLED"
			default:
				result.Status, code = "TIMEOUT", "TASK_TIMEOUT"
			}
		}
		if code != "" {
			result.ErrorCode = code
			return result
		}
		encoded, err := json.Marshal(data)
		if err != nil || len(encoded) > 800*1024 {
			result.ErrorCode = "RESULT_TOO_LARGE"
			return result
		}
		result.Status, result.Result = "SUCCESS", json.RawMessage(encoded)
		return result
	}
	if files.IsAction(task.Action) {
		result.FileTask = true
		maxSeconds := 60
		if files.IsArchive(task.Action) || files.IsTransfer(task.Action) {
			maxSeconds = 900
		}
		if task.TimeoutSeconds < 1 || task.TimeoutSeconds > maxSeconds {
			result.ErrorCode = "INVALID_PAYLOAD"
			return result
		}
		limit := 15 * time.Second
		if files.IsArchive(task.Action) || files.IsTransfer(task.Action) {
			limit = 900 * time.Second
		}
		ctx, cancel := context.WithTimeout(parent, min(limit, time.Duration(task.TimeoutSeconds)*time.Second))
		defer cancel()
		data, code, diagnostic := files.ExecuteDiagnosed(ctx, task.Action, task.Payload, e.statePath, e.administrator)
		if code != "" {
			result.ErrorCode = code
			result.FileStage, result.FileCause = diagnostic.Stage, diagnostic.Cause
			if errors.Is(parent.Err(), context.Canceled) && (files.IsArchive(task.Action) || files.IsTransfer(task.Action)) &&
				code != "FILE_WRITE_OUTCOME_UNKNOWN" && code != "FILE_PARTIAL_FAILURE" {
				result.Status, result.ErrorCode = "CANCELLED", "FILE_TASK_CANCELLED"
				return result
			}
			if errors.Is(ctx.Err(), context.DeadlineExceeded) {
				if files.IsWrite(task.Action) {
					if code != "FILE_PARTIAL_FAILURE" {
						result.ErrorCode = "FILE_WRITE_OUTCOME_UNKNOWN"
					}
				} else {
					result.Status, result.ErrorCode = "TIMEOUT", "TASK_TIMEOUT"
				}
			}
			return result
		}
		encoded, err := json.Marshal(data)
		if err != nil || len(encoded) > 1600*1024 {
			result.ErrorCode = "RESULT_TOO_LARGE"
			return result
		}
		result.Status, result.Result = "SUCCESS", json.RawMessage(encoded)
		return result
	}
	spec, ok := e.handlers[task.Action]
	if !ok {
		result.ErrorCode = "UNSUPPORTED_ACTION"
		return result
	}
	var payload map[string]json.RawMessage
	if json.Unmarshal(task.Payload, &payload) != nil || payload == nil || len(payload) != 0 ||
		task.TimeoutSeconds <= 0 || task.TimeoutSeconds > 60 {
		result.ErrorCode = "INVALID_PAYLOAD"
		return result
	}
	ctx, cancel := context.WithTimeout(parent, min(spec.Timeout, time.Duration(task.TimeoutSeconds)*time.Second))
	defer cancel()
	data, err := spec.Run(ctx)
	if errors.Is(ctx.Err(), context.DeadlineExceeded) || errors.Is(err, context.DeadlineExceeded) {
		result.Status, result.ErrorCode = "TIMEOUT", "TASK_TIMEOUT"
		return result
	}
	if err != nil || ctx.Err() != nil {
		result.ErrorCode = "COLLECTION_FAILED"
		return result
	}
	if fields, ok := data.(map[string]any); ok {
		fields["collectedAt"] = time.Now().UTC().Format(time.RFC3339)
	}
	// Bound serialization before attempting delivery. Collectors expose only their typed fields.
	encoded, err := json.Marshal(data)
	if err != nil || len(encoded) > 12*1024 {
		result.ErrorCode = "RESULT_TOO_LARGE"
		return result
	}
	result.Status, result.Result = "SUCCESS", json.RawMessage(encoded)
	return result
}
