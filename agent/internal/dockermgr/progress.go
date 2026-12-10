package dockermgr

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

type ProgressEvent struct {
	Step      string `json:"step"`
	Status    string `json:"status"`
	ElapsedMS int64  `json:"elapsedMs"`
}

type progressKey struct{}
type Progress struct {
	mu      sync.Mutex
	events  []ProgressEvent
	started time.Time
	changed bool
}

func WithProgress(ctx context.Context) (context.Context, *Progress) {
	state := &Progress{started: time.Now()}
	return context.WithValue(ctx, progressKey{}, state), state
}

func (p *Progress) Snapshot(onlyChanged bool) []ProgressEvent {
	p.mu.Lock()
	defer p.mu.Unlock()
	if onlyChanged && !p.changed {
		return nil
	}
	p.changed = false
	return slices.Clone(p.events)
}

var stepName = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,95}$`)
var progressStates = []string{"queued", "running", "done", "failed", "pulling", "downloading", "extracting", "verifying", "waiting", "cached", "creating", "starting", "stopping", "removing", "recreating", "building"}

func emit(ctx context.Context, step, status string) {
	p, _ := ctx.Value(progressKey{}).(*Progress)
	if p == nil || !stepName.MatchString(step) || !slices.Contains(progressStates, status) {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	for i, event := range p.events {
		if event.Step == step {
			if event.Status != status {
				p.events[i] = ProgressEvent{step, status, time.Since(p.started).Milliseconds()}
				p.changed = true
			}
			return
		}
	}
	if len(p.events) == 32 {
		p.events = p.events[1:]
	}
	p.events = append(p.events, ProgressEvent{step, status, time.Since(p.started).Milliseconds()})
	p.changed = true
}

var dockerProgress = map[string]string{
	"pulling fs layer": "pulling", "pulling": "pulling", "downloading": "downloading", "extracting": "extracting",
	"waiting": "waiting", "verifying checksum": "verifying", "download complete": "done", "pull complete": "done",
	"already exists": "cached", "pulled": "done", "created": "done", "started": "done", "stopped": "done", "removed": "done",
	"creating": "creating", "starting": "starting", "stopping": "stopping", "removing": "removing", "recreating": "recreating",
	"building": "building", "built": "done", "done": "done", "error": "failed", "running": "running",
}

type composeProgressWriter struct {
	ctx      context.Context
	mu       sync.Mutex
	line     []byte
	discard  bool
	sequence int
	steps    map[string]string
	failure  fault
}

func (w *composeProgressWriter) Write(chunk []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	for _, b := range chunk {
		if b == '\n' || b == '\r' {
			if !w.discard && len(w.line) > 0 {
				w.parse(w.line)
			}
			w.line = w.line[:0]
			w.discard = false
		} else if !w.discard {
			if len(w.line) == 8192 {
				w.discard = true
			} else {
				w.line = append(w.line, b)
			}
		}
	}
	return len(chunk), nil
}

func (w *composeProgressWriter) parse(line []byte) {
	lower := strings.ToLower(string(line))
	switch {
	case strings.Contains(lower, "port is already allocated"), strings.Contains(lower, "address already in use"):
		w.failure = conflict
	case strings.Contains(lower, "manifest unknown"), strings.Contains(lower, "no such image"):
		w.failure = notFound
	}
	var event struct {
		ID       string
		Status   string
		Text     string
		Error    string
		Vertexes []struct {
			Digest    string
			Completed *time.Time
			Cached    bool
			Error     string
		}
	}
	if json.Unmarshal(line, &event) != nil {
		return
	}
	status := dockerProgress[strings.ToLower(event.Status)]
	if status == "" {
		status = dockerProgress[strings.ToLower(event.Text)]
	}
	if status != "" && event.ID != "" {
		emit(w.ctx, w.step(event.ID), status)
	}
	for _, vertex := range event.Vertexes {
		if vertex.Digest == "" {
			continue
		}
		status := "building"
		switch {
		case vertex.Error != "":
			status = "failed"
		case vertex.Cached:
			status = "cached"
		case vertex.Completed != nil:
			status = "done"
		}
		emit(w.ctx, w.step(vertex.Digest), status)
	}
}

func (w *composeProgressWriter) step(id string) string {
	if w.steps == nil {
		w.steps = map[string]string{}
	}
	if existing := w.steps[id]; existing != "" {
		return existing
	}
	if len(w.steps) >= 96 {
		return "compose"
	}
	w.sequence++
	step := fmt.Sprintf("step-%d", w.sequence)
	w.steps[id] = step
	return step
}
