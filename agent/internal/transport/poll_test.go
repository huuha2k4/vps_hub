package transport

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"testing"
	"time"

	"vpshub/agent/internal/client"
)

type fakeBackend struct {
	polls int
	err   error
}

type retryBackend struct{ attempts int }

func (b *retryBackend) Poll(context.Context, string) (client.PollReply, error) {
	b.attempts++
	if b.attempts == 1 {
		return client.PollReply{}, client.RetryError{After: 360 * time.Second}
	}
	return client.PollReply{PollIntervalSeconds: 5, NextPollAfterSeconds: 2, Mode: "BUSY"}, nil
}

func (*retryBackend) Submit(context.Context, string, string, client.Result) error { return nil }

func TestRetryAfterAndAdaptiveInterval(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var waits []time.Duration
	poller := Poller{Backend: new(retryBackend), Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		Wait: func(_ context.Context, duration time.Duration) bool {
			waits = append(waits, duration)
			if len(waits) == 2 {
				cancel()
			}
			return ctx.Err() == nil
		}}
	if err := poller.Run(ctx, ""); err != nil {
		t.Fatal(err)
	}
	if len(waits) != 2 || waits[0] < 360*time.Second || waits[0] >= 397*time.Second ||
		waits[1] < 2*time.Second || waits[1] >= 3*time.Second {
		t.Fatalf("unexpected adaptive waits: %v", waits)
	}
}

func (f *fakeBackend) Poll(context.Context, string) (client.PollReply, error) {
	f.polls++
	if f.err != nil {
		return client.PollReply{}, f.err
	}
	if f.polls <= 2 {
		return client.PollReply{}, client.ErrUnavailable
	}
	return client.PollReply{PollIntervalSeconds: 360}, nil
}
func (f *fakeBackend) Submit(context.Context, string, string, client.Result) error { return nil }

func TestReconnectAndShutdown(t *testing.T) {
	backend := new(fakeBackend)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var waits []time.Duration
	poller := Poller{Backend: backend, Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		Wait: func(ctx context.Context, d time.Duration) bool {
			waits = append(waits, d)
			if len(waits) == 3 {
				cancel()
			}
			return ctx.Err() == nil
		}}
	if err := poller.Run(ctx, ""); err != nil {
		t.Fatal(err)
	}
	if backend.polls != 3 || len(waits) != 3 || waits[0] < 5*time.Second || waits[0] >= 6*time.Second ||
		waits[1] < 10*time.Second || waits[1] >= 11*time.Second || waits[2] < 360*time.Second {
		t.Fatalf("unexpected retries: %v", waits)
	}
	backend.err = client.ErrUnauthorized
	if err := poller.Run(context.Background(), ""); !errors.Is(err, client.ErrUnauthorized) {
		t.Fatal("agent must stop on revocation")
	}
}
