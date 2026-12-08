package collector

import (
	"context"
	"io"
	"net/http"
	"net/netip"
	"regexp"
	"strings"
	"time"
)

var excludedPublic = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"), netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("192.0.0.0/24"), netip.MustParsePrefix("192.0.2.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"), netip.MustParsePrefix("198.51.100.0/24"),
	netip.MustParsePrefix("203.0.113.0/24"), netip.MustParsePrefix("240.0.0.0/4"),
	netip.MustParsePrefix("2001:db8::/32"), netip.MustParsePrefix("3fff::/20"),
	netip.MustParsePrefix("2001::/23"), netip.MustParsePrefix("2002::/16"),
}

var globalV6 = netip.MustParsePrefix("2000::/3")
var sharedV4 = netip.MustParsePrefix("100.64.0.0/10")
var awsRegion = regexp.MustCompile(`^[a-z][a-z0-9-]{2,29}-[0-9]{1,2}$`)

func publicAddress(ip netip.Addr) bool {
	if !ip.IsGlobalUnicast() || ip.IsPrivate() || (ip.Is6() && !globalV6.Contains(ip)) {
		return false
	}
	for _, prefix := range excludedPublic {
		if prefix.Contains(ip) {
			return false
		}
	}
	return true
}

type networkAddresses struct {
	public4, public6, private4, private6 *string
}

func (addresses *networkAddresses) observe(ip netip.Addr) {
	value := ip.String()
	switch {
	case ip.Is4() && (ip.IsPrivate() || sharedV4.Contains(ip)) && addresses.private4 == nil:
		addresses.private4 = &value
	case ip.Is6() && ip.IsPrivate() && addresses.private6 == nil:
		addresses.private6 = &value
	case ip.Is4() && publicAddress(ip) && addresses.public4 == nil:
		addresses.public4 = &value
	case ip.Is6() && publicAddress(ip) && addresses.public6 == nil:
		addresses.public6 = &value
	}
}

type ec2Network struct {
	public4, private4, region *string
}

func ec2Metadata(ctx context.Context, host string) ec2Network {
	ctx, cancel := context.WithTimeout(ctx, 1100*time.Millisecond)
	defer cancel()
	// Metadata is link-local. Disable proxies and redirects, and never fall back to IMDSv1.
	transport := &http.Transport{DisableKeepAlives: true}
	client := &http.Client{Transport: transport, CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}}
	get := func(method, path, token string, limit int64) string {
		request, err := http.NewRequestWithContext(ctx, method, host+path, nil)
		if err != nil {
			return ""
		}
		if method == http.MethodPut {
			request.Header.Set("X-aws-ec2-metadata-token-ttl-seconds", "10")
		} else {
			request.Header.Set("X-aws-ec2-metadata-token", token)
		}
		response, err := client.Do(request)
		if err != nil {
			return ""
		}
		defer response.Body.Close()
		if response.StatusCode != http.StatusOK {
			return ""
		}
		body, err := io.ReadAll(io.LimitReader(response.Body, limit+1))
		if err != nil || int64(len(body)) > limit {
			return ""
		}
		return strings.TrimSpace(string(body))
	}
	token := get(http.MethodPut, "/latest/api/token", "", 4096)
	if token == "" {
		return ec2Network{}
	}
	var result ec2Network
	for _, path := range []string{"public-ipv4", "local-ipv4", "placement/region"} {
		value := get(http.MethodGet, "/latest/meta-data/"+path, token, 64)
		ip, _ := netip.ParseAddr(value)
		switch path {
		case "public-ipv4":
			if ip.Is4() && publicAddress(ip) {
				result.public4 = &value
			}
		case "local-ipv4":
			if ip.Is4() && ip.IsGlobalUnicast() {
				// AWS defines this field as the primary private IP, including custom VPC CIDRs.
				result.private4 = &value
			}
		case "placement/region":
			if awsRegion.MatchString(value) {
				result.region = &value
			}
		}
	}
	return result
}
