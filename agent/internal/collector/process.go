package collector

import (
	"context"
	"os"
	"runtime"
	"sort"
	"strconv"
	"strings"
)

func listPIDs() ([]int, error) {
	entries, err := os.ReadDir("/proc")
	if err != nil {
		return nil, err
	}
	var pids []int
	for _, entry := range entries {
		if id, err := strconv.Atoi(entry.Name()); err == nil && id > 0 && entry.IsDir() {
			pids = append(pids, id)
		}
	}
	sort.Ints(pids)
	return pids, nil
}

type processStat struct {
	PID      int     `json:"pid"`
	Name     string  `json:"name"`
	User     string  `json:"user"`
	CPUUsage float64 `json:"cpuUsage"`
	RAMBytes uint64  `json:"ramBytes"`
	Status   string  `json:"status"`
	ticks    uint64
	start    uint64
}

func procStat(pid int) (processStat, bool) {
	stat := read("/proc/" + strconv.Itoa(pid) + "/stat")
	head, tail := strings.IndexByte(stat, '('), strings.LastIndexByte(stat, ')')
	if head < 0 || tail <= head {
		return processStat{}, false
	}
	fields := strings.Fields(stat[tail+1:])
	if len(fields) < 22 {
		return processStat{}, false
	}
	return processStat{
		PID: pid, Name: clean(stat[head+1:tail], 100), Status: clean(fields[0], 16),
		ticks: unsigned(fields[11]) + unsigned(fields[12]), start: unsigned(fields[19]),
		RAMBytes: unsigned(fields[21]) * uint64(os.Getpagesize()),
	}, true
}

func users() map[string]string {
	names := make(map[string]string)
	scan("/etc/passwd", func(line string) {
		fields := strings.Split(line, ":")
		if len(fields) > 2 {
			names[fields[2]] = clean(fields[0], 100)
		}
	})
	return names
}

func Processes(ctx context.Context) (any, error) {
	const limit = 64
	pids, err := listPIDs()
	if err != nil {
		return nil, err
	}
	pids = pids[:min(len(pids), 1024)]
	first := make(map[int]processStat)
	total1, _ := cpu()
	for _, pid := range pids {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if stat, ok := procStat(pid); ok {
			first[pid] = stat
		}
	}
	if err := sample(ctx); err != nil {
		return nil, err
	}
	total2, _ := cpu()
	ticks := delta(total2, total1)
	names := users()
	data := make([]processStat, 0, len(first))
	for pid, prior := range first {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		current, ok := procStat(pid)
		if !ok || current.start != prior.start {
			continue
		}
		if ticks > 0 {
			current.CPUUsage = 100 * float64(delta(current.ticks, prior.ticks)) / float64(ticks) * float64(runtime.NumCPU())
		}
		data = append(data, current)
	}
	sort.Slice(data, func(i, j int) bool {
		if data[i].CPUUsage != data[j].CPUUsage {
			return data[i].CPUUsage > data[j].CPUUsage
		}
		return data[i].PID < data[j].PID
	})
	truncated := len(data) > limit || len(pids) == 1024
	data = data[:min(limit, len(data))]
	for index := range data {
		scan("/proc/"+strconv.Itoa(data[index].PID)+"/status", func(line string) {
			if uid, ok := strings.CutPrefix(line, "Uid:"); ok {
				fields := strings.Fields(uid)
				if len(fields) == 0 {
					return
				}
				data[index].User = names[fields[0]]
				if data[index].User == "" {
					data[index].User = clean(fields[0], 100)
				}
			}
		})
	}
	return map[string]any{"processes": data, "truncated": truncated}, nil
}
