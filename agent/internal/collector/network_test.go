package collector

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"testing"
)

func TestAddressClassification(t *testing.T) {
	for ip, want := range map[string]bool{
		"172.31.0.4": false, "100.64.0.4": false, "192.0.2.1": false, "169.254.169.254": false,
		"8.8.8.8": true, "2600:1f18::1": true, "fc00::1": false, "fe80::1": false, "2001:db8::1": false,
	} {
		if got := publicAddress(netip.MustParseAddr(ip)); got != want {
			t.Errorf("%s: public=%v, want %v", ip, got, want)
		}
	}
}

func TestIMDSv2AllowedPaths(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/latest/api/token" && r.Method == http.MethodPut && r.Header.Get("X-aws-ec2-metadata-token-ttl-seconds") == "10" {
			fmt.Fprint(w, "test-token")
			return
		}
		values := map[string]string{
			"/latest/meta-data/local-ipv4": "172.31.10.9", "/latest/meta-data/public-ipv4": "8.8.8.8",
			"/latest/meta-data/placement/region": "ap-southeast-1",
		}
		value := values[r.URL.Path]
		if r.Method != http.MethodGet || r.Header.Get("X-aws-ec2-metadata-token") != "test-token" || value == "" {
			t.Errorf("unexpected metadata request %s %s", r.Method, r.URL.Path)
			w.WriteHeader(403)
			return
		}
		fmt.Fprint(w, value)
	}))
	defer server.Close()
	result := ec2Metadata(context.Background(), server.URL)
	if result.private4 == nil || *result.private4 != "172.31.10.9" || result.public4 == nil || *result.public4 != "8.8.8.8" ||
		result.region == nil || *result.region != "ap-southeast-1" {
		t.Fatalf("unexpected metadata result: %+v", result)
	}
}
