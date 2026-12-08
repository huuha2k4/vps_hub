package executor

import (
	"context"
	"testing"
	"time"

	"vpshub/agent/internal/client"
)

func TestTimeoutAndAllowlist(t *testing.T) {
	e := New("0.3.0", "")
	result := e.Execute(context.Background(), client.Task{Action: "SHELL", Payload: []byte("{}"), TimeoutSeconds: 5})
	if result.ErrorCode != "UNSUPPORTED_ACTION" {
		t.Fatal("unexpected action was accepted")
	}
	result = e.Execute(context.Background(), client.Task{Action: "SYSTEM_INFO", Payload: []byte("{\"cmd\":\"sh\"}"), TimeoutSeconds: 5})
	if result.ErrorCode != "INVALID_PAYLOAD" {
		t.Fatal("unexpected payload was accepted")
	}
	e.handlers["SYSTEM_INFO"] = Spec{Timeout: time.Millisecond, Run: func(ctx context.Context) (any, error) {
		<-ctx.Done()
		return nil, ctx.Err()
	}}
	result = e.Execute(context.Background(), client.Task{Action: "SYSTEM_INFO", Payload: []byte("{}"), TimeoutSeconds: 5})
	if result.Status != "TIMEOUT" || result.ErrorCode != "TASK_TIMEOUT" {
		t.Fatal("timeout not reported")
	}
}
