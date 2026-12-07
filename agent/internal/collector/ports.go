package collector

import (
	"context"
	"encoding/binary"
	"encoding/hex"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type port struct {
	Port        uint64  `json:"port"`
	Protocol    string  `json:"protocol"`
	Address     string  `json:"address"`
	PID         *int    `json:"pid"`
	ProcessName *string `json:"processName"`
}

func socketAddress(value string) (string, uint64, bool) {
	address, number, ok := strings.Cut(value, ":")
	data, err := hex.DecodeString(address)
	if !ok || err != nil || (len(data) != 4 && len(data) != 16) {
		return "", 0, false
	}
	for i := 0; i < len(data); i += 4 {
		binary.BigEndian.PutUint32(data[i:i+4], binary.NativeEndian.Uint32(data[i:i+4]))
	}
	parsed, err := strconv.ParseUint(number, 16, 16)
	return net.IP(data).String(), parsed, err == nil && parsed > 0
}

func Ports(ctx context.Context) (any, error) {
	const limit = 96
	rows := make([]port, 0, limit)
	byINode := make(map[string][]int)
	truncated := false
	for _, table := range []string{"tcp", "tcp6", "udp", "udp6"} {
		protocol := table[:3]
		state := "0A"
		if protocol == "udp" {
			state = "07"
		}
		scan("/proc/net/"+table, func(line string) {
			if ctx.Err() != nil {
				return
			}
			fields := strings.Fields(line)
			if len(fields) < 10 || fields[3] != state {
				return
			}
			address, number, ok := socketAddress(fields[1])
			if !ok {
				return
			}
			if len(rows) == limit {
				truncated = true
				return
			}
			byINode[fields[9]] = append(byINode[fields[9]], len(rows))
			rows = append(rows, port{Port: number, Protocol: protocol, Address: address})
		})
	}
	pids, err := listPIDs()
	if err != nil {
		return nil, err
	}
	for _, pid := range pids[:min(len(pids), 1024)] {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if len(byINode) == 0 {
			break
		}
		root := "/proc/" + strconv.Itoa(pid) + "/fd"
		dir, err := os.Open(root)
		if err != nil {
			continue
		}
		fds, _ := dir.Readdirnames(256)
		dir.Close()
		for _, fd := range fds {
			dest, _ := os.Readlink(filepath.Join(root, fd))
			if !strings.HasPrefix(dest, "socket:[") || !strings.HasSuffix(dest, "]") {
				continue
			}
			inode := dest[8 : len(dest)-1]
			indices := byINode[inode]
			if len(indices) == 0 {
				continue
			}
			stat, ok := procStat(pid)
			if !ok {
				continue
			}
			for _, i := range indices {
				rows[i].PID = &stat.PID
				rows[i].ProcessName = &stat.Name
			}
			delete(byINode, inode)
		}
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	return map[string]any{"ports": rows, "truncated": truncated}, nil
}
