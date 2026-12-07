package collector

import (
	"context"
	"encoding/json"
	"net"
	"strconv"
	"testing"
)

func TestCollectors(t *testing.T) {
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	for _, tc := range []struct {
		name, key string
		fn        func(context.Context) (any, error)
	}{
		{"system", "hostname", SystemInfo}, {"metrics", "cpuUsage", Metrics},
		{"processes", "processes", Processes}, {"ports", "ports", Ports}, {"software", "software", Software},
	} {
		t.Run(tc.name, func(t *testing.T) {
			result, err := tc.fn(context.Background())
			if err != nil {
				t.Fatal(err)
			}
			fields := result.(map[string]any)
			if _, ok := fields[tc.key]; !ok {
				t.Fatalf("missing %s", tc.key)
			}
			encoded, err := json.Marshal(result)
			if err != nil || !json.Valid(encoded) {
				t.Fatalf("invalid JSON: %v", err)
			}
			if tc.key == "ports" {
				want := uint64(listener.Addr().(*net.TCPAddr).Port)
				for _, p := range fields[tc.key].([]port) {
					if p.Port == want && p.Address == "127.0.0.1" {
						return
					}
				}
				t.Errorf("bound port %s not found", strconv.FormatUint(want, 10))
			}
		})
	}
}

func TestSocketAddress(t *testing.T) {
	for _, tests := range []struct{ input, address string }{{"0100007F:0050", "127.0.0.1"},
		{"00000000000000000000000001000000:0050", "::1"}} {
		addr, port, ok := socketAddress(tests.input)
		if !ok || port != 80 || addr != tests.address {
			t.Errorf("unexpected address %s port %d", addr, port)
		}
	}
}
