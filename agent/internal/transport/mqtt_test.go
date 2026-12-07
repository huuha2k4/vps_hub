package transport

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"testing"
	"time"

	"vpshub/agent/internal/client"
)

func TestWakeValidationAndDuplicate(t *testing.T) {
	now := time.Now()
	event := wakeEvent{ID: "98cbad7e-daff-4f2d-b3e8-5a36457b0864", Type: "task.ready", Timestamp: now}
	payload, _ := json.Marshal(event)
	var seen recentEvents
	if _, ok := seen.accept(payload, true, now); ok {
		t.Fatal("accepted retained wake")
	}
	if _, ok := seen.accept(payload, false, now.Add(6*time.Minute)); ok {
		t.Fatal("accepted stale wake")
	}
	if _, ok := seen.accept(payload, false, now.Add(-time.Minute)); ok {
		t.Fatal("accepted future wake")
	}
	if _, ok := seen.accept(append(append([]byte(nil), payload...), []byte("{}")...), false, now); ok {
		t.Fatal("accepted trailing JSON")
	}
	if _, ok := seen.accept(make([]byte, 513), false, now); ok {
		t.Fatal("accepted oversized wake")
	}
	if _, ok := seen.accept(payload, false, now); !ok {
		t.Fatal("discarded valid wake")
	}
	if _, ok := seen.accept(payload, false, now); ok {
		t.Fatal("accepted duplicate wake")
	}
}

type disconnectedBrokerBackend struct {
	fakeBackend
	claims int
}

func (b *disconnectedBrokerBackend) Claim(context.Context, string) (client.PollReply, error) {
	b.claims++
	return client.PollReply{}, client.ErrUnauthorized
}

func (*disconnectedBrokerBackend) MQTT(context.Context, string) (client.MQTTConfig, error) {
	return client.MQTTConfig{}, client.ErrUnavailable
}

func TestMQTTChecksAtBootBeforeBrokerAndStopsIfRevoked(t *testing.T) {
	backend := new(disconnectedBrokerBackend)
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	runner := EventRunner{Backend: backend, Logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	err := runner.Run(ctx, "", "", client.MQTTConfig{})
	if !errors.Is(err, client.ErrUnauthorized) || backend.claims != 1 || backend.polls != 0 {
		t.Fatalf("expected a boot claim and stop on revocation, got %v with %d claims and %d polls", err, backend.claims, backend.polls)
	}
}
