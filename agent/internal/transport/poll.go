package transport

import (
	"context"
	"errors"
	"log/slog"
	"math/rand/v2"
	"time"

	"vpshub/agent/internal/client"
	"vpshub/agent/internal/files"
)

type Backend interface {
	Poll(context.Context, string) (client.PollReply, error)
	Submit(context.Context, string, string, client.Result) error
}

type Execute func(context.Context, client.Task) client.Result

type Poller struct {
	Backend Backend
	Execute Execute
	Logger  *slog.Logger
	Wait    func(context.Context, time.Duration) bool
}

func wait(ctx context.Context, delay time.Duration) bool {
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}

func positiveJitter(base time.Duration) time.Duration {
	return base + time.Duration(rand.Int64N(int64(base/10)+1))
}

func (p Poller) Run(ctx context.Context, credential string) error {
	sleep := p.Wait
	if sleep == nil {
		sleep = wait
	}
	backoff := time.Duration(0)
	for ctx.Err() == nil {
		reply, err := p.Backend.Poll(ctx, credential)
		if errors.Is(err, client.ErrUnauthorized) {
			return err
		}
		if err != nil {
			if backoff == 0 {
				backoff = 5 * time.Second
			} else {
				backoff = min(backoff*2, 10*time.Minute)
			}
			next := backoff
			var retry client.RetryError
			if errors.As(err, &retry) {
				next = max(next, retry.After)
			}
			p.Logger.Warn("poll failed", "mode", "BACKOFF", "retry_seconds", int(next.Seconds()))
			if !sleep(ctx, positiveJitter(next)) {
				break
			}
			continue
		}
		backoff = 0
		if reply.Task != nil {
			if err := p.executeTask(ctx, credential, *reply.Task, sleep); errors.Is(err, client.ErrUnauthorized) {
				return err
			}
		}
		if !sleep(ctx, positiveJitter(reply.Delay())) {
			break
		}
	}
	return nil
}

func (p Poller) executeTask(ctx context.Context, credential string, task client.Task, sleep func(context.Context, time.Duration) bool) error {
	if time.Until(task.LeaseExpiresAt) <= time.Duration(task.TimeoutSeconds)*time.Second {
		return client.ErrConflict
	}
	started := time.Now()
	result := p.Execute(ctx, task)
	executed := time.Now()
	err := client.ErrUnavailable
	for delay := time.Second; ctx.Err() == nil && time.Until(task.LeaseExpiresAt) > time.Second; delay = min(delay*2, 5*time.Second) {
		submitCtx, cancel := context.WithDeadline(ctx, task.LeaseExpiresAt)
		err = p.Backend.Submit(submitCtx, credential, task.ID, result)
		cancel()
		if !errors.Is(err, client.ErrUnavailable) || time.Until(task.LeaseExpiresAt) <= delay || !sleep(ctx, positiveJitter(delay)) {
			break
		}
	}
	p.Logger.Info("task completed locally", "action", safeAction(task.Action), "delivered", err == nil,
		"status", result.Status, "error_code", result.ErrorCode)
	if result.FileTask && result.FileStage != "" {
		p.Logger.Warn("file task diagnostic", "action", safeAction(task.Action), "error_code", result.ErrorCode,
			"stage", result.FileStage, "cause", result.FileCause)
	}
	p.Logger.Debug("task timings", "execution_ms", executed.Sub(started).Milliseconds(), "submit_ms", time.Since(executed).Milliseconds())
	return err
}

func safeAction(action string) string {
	if files.IsAction(action) {
		return action
	}
	switch action {
	case "SYSTEM_INFO", "GET_METRICS", "LIST_PROCESSES", "LIST_PORTS", "DETECT_SOFTWARE":
		return action
	default:
		return "UNKNOWN"
	}
}
