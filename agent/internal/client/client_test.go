package client

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestHTTPSAndTimeout(t *testing.T) {
	tlsServer := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		<-r.Context().Done()
	}))
	defer tlsServer.Close()
	if _, err := New("http://localhost"); err == nil {
		t.Fatal("plain HTTP accepted")
	}
	base, _ := New(tlsServer.URL)
	if _, err := base.Poll(context.Background(), ""); !errors.Is(err, ErrUnavailable) {
		t.Fatal("untrusted certificate accepted")
	}
	trusted, _ := newClient(tlsServer.URL, tlsServer.Client().Transport)
	trusted.http.Timeout = 30 * time.Millisecond
	if _, err := trusted.Poll(context.Background(), ""); !errors.Is(err, ErrUnavailable) {
		t.Fatal("timeout was not enforced")
	}
}

func TestAgentProtocol(t *testing.T) {
	token := strings.Repeat("a", 64)
	tlsServer := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/agent/register":
			w.Write([]byte(`{"success":true,"data":{"agentId":"a","serverId":"s","pollIntervalSeconds":360,"credential":"` + token + `"}}`))
		case "/api/agent/tasks/poll":
			if r.Header.Get("Authorization") != "Bearer "+token {
				w.WriteHeader(401)
				return
			}
			w.Write([]byte(`{"success":true,"data":{"task":null,"pollIntervalSeconds":360}}`))
		default:
			t.Error("unexpected route")
		}
	}))
	defer tlsServer.Close()
	backend, _ := newClient(tlsServer.URL+"/api", tlsServer.Client().Transport)
	enrollment, err := backend.Register(context.Background(), token, "0.1.0")
	if err != nil || !enrollment.Valid() {
		t.Fatalf("register failed: %v", err)
	}
	if _, err := backend.Poll(context.Background(), "wrong"); !errors.Is(err, ErrUnauthorized) {
		t.Fatal("invalid credential not classified")
	}
	reply, err := backend.Poll(context.Background(), enrollment.Credential)
	if err != nil || reply.Task != nil || reply.PollIntervalSeconds != 360 {
		t.Fatal("invalid poll response")
	}
}
