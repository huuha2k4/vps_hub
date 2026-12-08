package collector

import (
	"bufio"
	"context"
	"errors"
	"net"
	"net/netip"
	"os"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unicode"
	"unicode/utf8"
)

func clean(value string, max int) string {
	value = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}
		return r
	}, strings.TrimSpace(value))
	if len(value) <= max {
		return value
	}
	value = value[:max]
	for !utf8.ValidString(value) {
		value = value[:len(value)-1]
	}
	return value
}

func read(path string) string {
	data, _ := os.ReadFile(path)
	return string(data)
}

func unsigned(value string) uint64 {
	number, _ := strconv.ParseUint(value, 10, 64)
	return number
}

func uptime() uint64 {
	fields := strings.Fields(read("/proc/uptime"))
	if len(fields) == 0 {
		return 0
	}
	return unsigned(strings.SplitN(fields[0], ".", 2)[0])
}

func memory() map[string]uint64 {
	values := make(map[string]uint64)
	for _, line := range strings.Split(read("/proc/meminfo"), "\n") {
		fields := strings.Fields(line)
		if len(fields) >= 2 {
			values[strings.TrimSuffix(fields[0], ":")] = unsigned(fields[1]) * 1024
		}
	}
	return values
}

func disk() (total, used uint64, err error) {
	var fs syscall.Statfs_t
	if err = syscall.Statfs("/", &fs); err != nil {
		return
	}
	total = fs.Blocks * uint64(fs.Bsize)
	used = total - min(total, fs.Bfree*uint64(fs.Bsize))
	return
}

type networkInterface struct {
	Name      string   `json:"name"`
	Addresses []string `json:"addresses"`
}

func SystemInfo(ctx context.Context) (any, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	host, _ := os.Hostname()
	release := make(map[string]string)
	for _, line := range strings.Split(read("/etc/os-release"), "\n") {
		key, val, ok := strings.Cut(line, "=")
		if ok {
			release[key] = strings.Trim(val, "\"'")
		}
	}
	model := ""
	for _, line := range strings.Split(read("/proc/cpuinfo"), "\n") {
		key, val, ok := strings.Cut(line, ":")
		if ok && (strings.TrimSpace(key) == "model name" || strings.TrimSpace(key) == "Hardware") {
			model = val
			break
		}
	}
	interfaces := make([]networkInterface, 0)
	var network networkAddresses
	devices, err := net.Interfaces()
	if err != nil {
		return nil, err
	}
	for _, device := range devices {
		if device.Flags&net.FlagLoopback != 0 || len(interfaces) == 32 {
			continue
		}
		entry := networkInterface{Name: clean(device.Name, 40), Addresses: []string{}}
		addresses, _ := device.Addrs()
		for _, address := range addresses {
			cidr, _, _ := strings.Cut(address.String(), "%")
			ip, _, err := net.ParseCIDR(cidr)
			if err != nil {
				host, _, _ := strings.Cut(cidr, "/")
				ip = net.ParseIP(host)
			}
			if ip == nil || len(entry.Addresses) == 16 {
				continue
			}
			value := ip.String()
			entry.Addresses = append(entry.Addresses, value)
			if addr, valid := netip.AddrFromSlice(ip); valid && device.Flags&net.FlagUp != 0 {
				network.observe(addr.Unmap())
			}
		}
		interfaces = append(interfaces, entry)
	}
	var totalDisk any
	if bytes, _, err := disk(); err == nil {
		totalDisk = bytes
	}
	var provider, region, timezone, bootedAt *string
	if strings.Contains(strings.ToLower(read("/sys/class/dmi/id/sys_vendor")), "amazon ec2") ||
		strings.Contains(strings.ToLower(read("/sys/hypervisor/uuid")), "ec2") {
		aws := "AWS"
		provider = &aws
		metadata := ec2Metadata(ctx, "http://169.254.169.254")
		network.public4 = metadata.public4
		if metadata.private4 != nil {
			network.private4 = metadata.private4
		}
		// EC2 can assign private IPv6 from GUA space. IMDS does not distinguish it.
		network.public6 = nil
		region = metadata.region
	}
	zone := clean(read("/etc/timezone"), 100)
	if target, err := os.Readlink("/etc/localtime"); err == nil {
		if _, name, ok := strings.Cut(target, "zoneinfo/"); ok {
			zone = clean(name, 100)
		}
	}
	if zone != "" {
		timezone = &zone
	}
	for _, line := range strings.Split(read("/proc/stat"), "\n") {
		if stamp, ok := strings.CutPrefix(line, "btime "); ok && unsigned(stamp) > 0 {
			value := time.Unix(int64(unsigned(stamp)), 0).UTC().Format(time.RFC3339)
			bootedAt = &value
			break
		}
	}
	mem := memory()
	var swap, ram any
	if size, found := mem["MemTotal"]; found {
		ram = size
	}
	if size, found := mem["SwapTotal"]; found {
		swap = size
	}
	publicIP := network.public4
	if publicIP == nil {
		publicIP = network.public6
	}
	text := func(value string, size int) any {
		if value = clean(value, size); value != "" {
			return value
		}
		return nil
	}
	return map[string]any{
		"hostname": text(host, 255), "osName": text(release["NAME"], 100), "osVersion": text(release["VERSION_ID"], 100),
		"kernel": text(read("/proc/sys/kernel/osrelease"), 100), "architecture": runtime.GOARCH, "cpuModel": text(model, 255),
		"cpuCores": runtime.NumCPU(), "totalRamBytes": ram, "totalDiskBytes": totalDisk,
		"uptimeSeconds": uptime(), "ipAddress": publicIP, "interfaces": interfaces,
		"publicIpv4": network.public4, "publicIpv6": network.public6, "privateIpv4": network.private4, "privateIpv6": network.private6,
		"swapTotalBytes": swap, "timezone": timezone, "bootedAt": bootedAt, "detectedProvider": provider, "region": region,
	}, nil
}

func cpu() (total, idle uint64) {
	fields := strings.Fields(strings.SplitN(read("/proc/stat"), "\n", 2)[0])
	if len(fields) < 5 || fields[0] != "cpu" {
		return
	}
	for _, number := range fields[1:min(len(fields), 9)] {
		total += unsigned(number)
	}
	idle = unsigned(fields[4])
	if len(fields) > 5 {
		idle += unsigned(fields[5])
	}
	return
}

func network() (rx, tx uint64) {
	for _, line := range strings.Split(read("/proc/net/dev"), "\n") {
		iface, data, found := strings.Cut(line, ":")
		fields := strings.Fields(data)
		if found && strings.TrimSpace(iface) != "lo" && len(fields) >= 9 {
			rx += unsigned(fields[0])
			tx += unsigned(fields[8])
		}
	}
	return
}

func sample(ctx context.Context) error {
	timer := time.NewTimer(250 * time.Millisecond)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func delta(after, before uint64) uint64 {
	if after < before {
		return 0
	}
	return after - before
}

func Metrics(ctx context.Context) (any, error) {
	start := time.Now()
	total1, idle1 := cpu()
	rx1, tx1 := network()
	if err := sample(ctx); err != nil {
		return nil, err
	}
	total2, idle2 := cpu()
	rx2, tx2 := network()
	seconds := time.Since(start).Seconds()
	ticks := delta(total2, total1)
	usage := 0.0
	if ticks > 0 {
		usage = 100 * float64(ticks-min(ticks, delta(idle2, idle1))) / float64(ticks)
	}
	load := strings.Fields(read("/proc/loadavg"))
	if len(load) < 3 || total2 == 0 {
		return nil, errors.New("system metrics unavailable")
	}
	averages := make([]float64, 3)
	for i := range averages {
		averages[i], _ = strconv.ParseFloat(load[i], 64)
	}
	mem := memory()
	ram := mem["MemTotal"]
	available, exists := mem["MemAvailable"]
	if !exists {
		available = mem["MemFree"] + mem["Buffers"] + mem["Cached"]
	}
	swap := mem["SwapTotal"]
	totalDisk, usedDisk, err := disk()
	if err != nil {
		return nil, err
	}
	pids, err := listPIDs()
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"cpuUsage": usage, "load1m": averages[0], "load5m": averages[1], "load15m": averages[2],
		"ramUsedBytes": delta(ram, available), "ramTotalBytes": ram, "swapUsedBytes": delta(swap, mem["SwapFree"]),
		"swapTotalBytes": swap, "diskUsedBytes": usedDisk, "diskTotalBytes": totalDisk,
		"networkRxBytes": rx2, "networkTxBytes": tx2, "networkRxSpeed": uint64(float64(delta(rx2, rx1)) / seconds),
		"networkTxSpeed": uint64(float64(delta(tx2, tx1)) / seconds), "processCount": len(pids), "uptimeSeconds": uptime(),
	}, nil
}

func scan(path string, fn func(string)) {
	file, err := os.Open(path)
	if err != nil {
		return
	}
	defer file.Close()
	reader := bufio.NewScanner(file)
	for reader.Scan() {
		fn(reader.Text())
	}
}
