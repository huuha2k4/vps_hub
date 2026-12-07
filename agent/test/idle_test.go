package test

import (
	"encoding/pem"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"vpshub/agent/internal/config"
)

func TestIdleLinux(t *testing.T) {
	binary := os.Getenv("VPSHUB_IDLE_BINARY")
	if binary == "" {
		t.Skip("set VPSHUB_IDLE_BINARY to a built native Linux agent")
	}
	interval := 240
	if input := os.Getenv("VPSHUB_IDLE_INTERVAL"); input != "" {
		value, err := strconv.Atoi(input)
		if err != nil || value < 15 || value > 600 {
			t.Fatal("VPSHUB_IDLE_INTERVAL must be between 15 and 600 seconds")
		}
		interval = value
	}
	var calls atomic.Int64
	token := strings.Repeat("a", 64)
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/agent/tasks/poll" || r.Header.Get("Authorization") != "Bearer "+token {
			t.Error("invalid idle request")
			w.WriteHeader(401)
			return
		}
		calls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"success":true,"data":{"task":null,"mode":"IDLE","pollIntervalSeconds":%d,"nextPollAfterSeconds":%d}}`, interval, interval)
	}))
	defer server.Close()
	dir := t.TempDir()
	ca, identity := filepath.Join(dir, "ca.pem"), filepath.Join(dir, "identity.json")
	if err := os.WriteFile(ca, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: server.Certificate().Raw}), 0600); err != nil {
		t.Fatal(err)
	}
	err := config.SaveNew(identity, config.Identity{AgentID: "a", ServerID: "s", Credential: token, PollIntervalSeconds: interval})
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(binary, "run", "--backend", server.URL, "--identity", identity, "--transport", "redis")
	cmd.Env = append(os.Environ(), "SSL_CERT_FILE="+ca)
	cmd.Stderr = os.Stderr
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if cmd.ProcessState == nil {
			_ = cmd.Process.Kill()
			_ = cmd.Wait()
		}
	}()
	for deadline := time.Now().Add(5 * time.Second); calls.Load() == 0; {
		if time.Now().After(deadline) {
			t.Fatal("agent did not poll")
		}
		time.Sleep(25 * time.Millisecond)
	}
	sample := func() (int, int) {
		t.Helper()
		dir := fmt.Sprintf("/proc/%d/", cmd.Process.Pid)
		status, err := os.ReadFile(dir + "status")
		if err != nil {
			t.Fatal(err)
		}
		stat, err := os.ReadFile(dir + "stat")
		if err != nil {
			t.Fatal(err)
		}
		var rss int
		for _, line := range strings.Split(string(status), "\n") {
			if strings.HasPrefix(line, "VmRSS:") {
				rss, _ = strconv.Atoi(strings.Fields(line)[1])
			}
		}
		fields := strings.Fields(string(stat)[strings.LastIndexByte(string(stat), ')')+1:])
		u, _ := strconv.Atoi(fields[11])
		s, _ := strconv.Atoi(fields[12])
		return rss, u + s
	}
	time.Sleep(time.Second)
	start := time.Now()
	rss1, ticks1 := sample()
	var peak = rss1
	for i := 0; i < 10; i++ {
		time.Sleep(time.Second)
		rss, _ := sample()
		peak = max(peak, rss)
	}
	_, ticks2 := sample()
	elapsed := time.Since(start).Seconds()
	rawHz, err := exec.Command("getconf", "CLK_TCK").Output()
	if err != nil {
		t.Fatal(err)
	}
	hz, err := strconv.Atoi(strings.TrimSpace(string(rawHz)))
	if err != nil || hz <= 0 {
		t.Fatal("invalid CLK_TCK")
	}
	t.Logf("interval %ds, idle %.2fs, RSS peak %.2f MiB, CPU %.3f%% of one core, polls %d", interval, elapsed, float64(peak)/1024,
		100*float64(ticks2-ticks1)/float64(hz)/elapsed, calls.Load())
	if peak >= 30*1024 || calls.Load() != 1 {
		t.Fatal("idle resource goal exceeded")
	}
	if err := cmd.Process.Signal(syscall.SIGTERM); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("agent did not shut down")
	}
}
