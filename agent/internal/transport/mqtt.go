package transport

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	mqtt "github.com/eclipse/paho.mqtt.golang"
	"vpshub/agent/internal/client"
)

type EventBackend interface {
	Backend
	Claim(context.Context, string) (client.PollReply, error)
	MQTT(context.Context, string) (client.MQTTConfig, error)
}

type EventRunner struct {
	CachePath string
	Backend   EventBackend
	Execute   Execute
	Logger    *slog.Logger
}

var (
	uuid         = regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$`)
	topicPattern = regexp.MustCompile(`^vpshub/v1/[a-z0-9-]{1,32}/agents/[a-f0-9-]{36}/wake$`)
	brokerID     = regexp.MustCompile(`^vpshub-(?:[a-f0-9]{12}|[a-f0-9]{32})-[a-f0-9-]{36}$`)
)

func validMQTT(cfg client.MQTTConfig, agentID string) bool {
	u, err := url.Parse(cfg.BrokerURL)
	return err == nil && (u.Scheme == "tls" || u.Scheme == "ssl") &&
		u.Hostname() != "" && u.Port() != "" && u.User == nil && u.RawQuery == "" &&
		u.Fragment == "" && (u.Path == "" || u.Path == "/") && uuid.MatchString(agentID) &&
		topicPattern.MatchString(cfg.Topic) && strings.HasSuffix(cfg.Topic, "/"+agentID+"/wake") &&
		brokerID.MatchString(cfg.ClientID) && strings.HasSuffix(cfg.ClientID, "-"+agentID) &&
		cfg.Username == cfg.ClientID && len(cfg.Password) == 43 &&
		(cfg.WakeMinIntervalSeconds == 0 || (cfg.WakeMinIntervalSeconds >= 5 && cfg.WakeMinIntervalSeconds <= 300)) &&
		cfg.KeepaliveSeconds >= 15 && cfg.KeepaliveSeconds <= 300 &&
		cfg.ReconcileSeconds >= 2 && cfg.ReconcileSeconds <= 86400 &&
		cfg.FallbackSeconds >= 2 && cfg.FallbackSeconds <= 1800
}

type wakeEvent struct {
	ID        string    `json:"eventId"`
	Type      string    `json:"eventType"`
	Timestamp time.Time `json:"timestamp"`
}

// A fixed-size ring makes replay handling independent of broker traffic volume.
type recentEvents struct {
	mu   sync.Mutex
	ids  [128]string
	next int
}

func (r *recentEvents) accept(payload []byte, retained bool, now time.Time) (wakeEvent, bool) {
	var event wakeEvent
	if retained || len(payload) == 0 || len(payload) > 512 {
		return event, false
	}
	reader := json.NewDecoder(bytes.NewReader(payload))
	reader.DisallowUnknownFields()
	if reader.Decode(&event) != nil || reader.Decode(new(any)) != io.EOF ||
		!uuid.MatchString(event.ID) || event.Type != "task.ready" ||
		event.Timestamp.Before(now.Add(-5*time.Minute)) || event.Timestamp.After(now.Add(30*time.Second)) {
		return event, false
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, id := range r.ids {
		if id == event.ID {
			return event, false
		}
	}
	r.ids[r.next] = event.ID
	r.next = (r.next + 1) % len(r.ids)
	return event, true
}

func notify(ch chan struct{}) {
	select {
	case ch <- struct{}{}:
	default:
	}
}

func mqttToken(ctx context.Context, token mqtt.Token) bool {
	select {
	case <-ctx.Done():
		return false
	case <-token.Done():
		return token.Error() == nil
	}
}

func brokerSession(ctx context.Context, cfg client.MQTTConfig, wake func(mqtt.Message), state func(bool)) bool {
	lost := make(chan struct{}, 1)
	host, _ := url.Parse(cfg.BrokerURL)
	opts := mqtt.NewClientOptions().AddBroker(cfg.BrokerURL).
		SetTLSConfig(&tls.Config{MinVersion: tls.VersionTLS12, ServerName: host.Hostname()}).
		SetClientID(cfg.ClientID).SetUsername(cfg.Username).SetPassword(cfg.Password).
		SetCleanSession(true).SetAutoReconnect(false).SetConnectRetry(false).
		SetConnectTimeout(5 * time.Second).SetWriteTimeout(4 * time.Second).
		SetKeepAlive(time.Duration(cfg.KeepaliveSeconds) * time.Second).SetPingTimeout(5 * time.Second)
	opts.SetConnectionLostHandler(func(_ mqtt.Client, _ error) { notify(lost) })
	socket := mqtt.NewClient(opts)
	defer socket.Disconnect(250)
	setup, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	if !mqttToken(setup, socket.Connect()) {
		return false
	}
	token := socket.Subscribe(cfg.Topic, 1, func(_ mqtt.Client, msg mqtt.Message) {
		if msg.Topic() == cfg.Topic {
			wake(msg)
		}
	})
	if !mqttToken(setup, token) {
		return false
	}
	sub, ok := token.(*mqtt.SubscribeToken)
	if !ok || sub.Result()[cfg.Topic] != 1 {
		return false
	}
	state(true)
	defer state(false)
	select {
	case <-ctx.Done():
	case <-lost:
	}
	return true
}

// One broker maintenance loop and one task worker. MQTT itself carries only a wake hint.
func (r EventRunner) Run(ctx context.Context, agentID, credential string, initial client.MQTTConfig) error {
	if initial.BrokerURL != "" && !validMQTT(initial, agentID) {
		return client.ErrRejected
	}
	brokerCtx, stop := context.WithCancel(ctx)
	done := make(chan struct{})
	defer func() { stop(); <-done }()
	changes, wakes := make(chan struct{}, 1), make(chan struct{}, 1)
	fatal := make(chan error, 1)
	var connected atomic.Bool
	var current atomic.Pointer[client.MQTTConfig]
	if initial.BrokerURL != "" {
		current.Store(&initial)
	}
	var recent recentEvents
	go func() {
		defer close(done)
		cfg := initial
		backoff := time.Second
		failures := 0
		for brokerCtx.Err() == nil {
			if cfg.BrokerURL == "" {
				var err error
				cfg, err = r.Backend.MQTT(brokerCtx, credential)
				if errors.Is(err, client.ErrUnauthorized) {
					fatal <- err
					return
				}
				if err != nil || !validMQTT(cfg, agentID) {
					cfg = client.MQTTConfig{}
				}
				if cfg.BrokerURL != "" {
					settings := cfg
					current.Store(&settings)
					if SaveMQTT(r.CachePath, cfg) != nil {
						r.Logger.Warn("could not persist MQTT settings")
					}
				}
			}
			wasConnected := false
			if cfg.BrokerURL != "" {
				wasConnected = brokerSession(brokerCtx, cfg, func(msg mqtt.Message) {
					now := time.Now()
					if event, ok := recent.accept(msg.Payload(), msg.Retained(), now); ok {
						r.Logger.Debug("mqtt wake", "wake_age_ms", now.Sub(event.Timestamp).Milliseconds())
						notify(wakes)
					}
				}, func(up bool) {
					connected.Store(up)
					if up {
						r.Logger.Info("MQTT subscribed")
					} else {
						r.Logger.Info("MQTT disconnected")
					}
					notify(changes)
				})
			}
			if wasConnected {
				failures = 0
				backoff = time.Second
			} else {
				failures++
			}
			if failures >= 3 {
				cfg = client.MQTTConfig{}
				failures = 0
			}
			if !wait(brokerCtx, positiveJitter(backoff)) {
				return
			}
			backoff = min(backoff*2, 5*time.Minute)
		}
	}()

	fallback := func() time.Duration {
		if cfg := current.Load(); cfg != nil {
			return time.Duration(cfg.FallbackSeconds) * time.Second
		}
		return 120 * time.Second
	}
	reconcile := func() time.Duration {
		if cfg := current.Load(); cfg != nil {
			return time.Duration(cfg.ReconcileSeconds) * time.Second
		}
		return 30 * time.Minute
	}
	timer := time.NewTimer(0)
	defer timer.Stop()
	wakeTimer := time.NewTimer(time.Hour)
	wakeTimer.Stop()
	defer wakeTimer.Stop()
	var wakeReady <-chan time.Time
	var lastCheck time.Time
	poller := Poller{Backend: r.Backend, Execute: r.Execute, Logger: r.Logger}
	boot := true
	postgresFallback := false
	retry := time.Duration(0)
	for {
		select {
		case <-ctx.Done():
			return nil
		case err := <-fatal:
			return err
		case <-changes:
			if !boot && !connected.Load() {
				timer.Reset(positiveJitter(fallback()))
				continue
			}
			postgresFallback = false
			retry = 0
		case <-wakes:
			if !connected.Load() || retry != 0 || wakeReady != nil {
				continue
			}
			if cfg := current.Load(); cfg != nil && cfg.WakeMinIntervalSeconds > 0 {
				interval := time.Duration(cfg.WakeMinIntervalSeconds) * time.Second
				if delay := time.Until(lastCheck.Add(interval)); delay > 0 {
					wakeTimer.Reset(delay)
					wakeReady = wakeTimer.C
					continue
				}
			}
		case <-wakeReady:
			wakeReady = nil
			if !connected.Load() || retry != 0 {
				continue
			}
		case <-timer.C:
		}
		if wakeReady != nil {
			wakeTimer.Stop()
			wakeReady = nil
		}
		lastCheck = time.Now()
		up := connected.Load()
		firstCheck := boot
		boot = false
		next := fallback()
		if up {
			next = reconcile()
		}
		method := r.Backend.Poll
		if up || firstCheck {
			method = r.Backend.Claim
		}
		reply, err := r.drain(ctx, poller, credential, method)
		if !up && !firstCheck && errors.Is(err, client.ErrUnavailable) {
			if postgresFallback {
				reply, err = r.drain(ctx, poller, credential, r.Backend.Claim)
			}
			postgresFallback = true
			next = max(next, 360*time.Second)
		} else {
			postgresFallback = false
		}
		if errors.Is(err, client.ErrUnauthorized) {
			return err
		}
		if err != nil {
			if retry == 0 {
				retry = 5 * time.Second
			} else {
				retry = min(retry*2, 5*time.Minute)
			}
			next = retry
			if !up {
				next = max(next, fallback())
			}
			if postgresFallback {
				next = max(next, 360*time.Second)
			}
			var hint client.RetryError
			if errors.As(err, &hint) {
				next = max(next, hint.After)
			}
			r.Logger.Warn("MQTT transport recovery", "broker_connected", up, "retry_seconds", int(next.Seconds()))
		} else {
			retry = 0
			if up && reply.Mode == "BUSY" {
				next = max(5*time.Second, reply.Delay())
			}
			if !up && !firstCheck {
				if !postgresFallback {
					next = reply.Delay()
				}
				r.Logger.Info("MQTT fallback check", "postgres_fallback", postgresFallback)
			}
		}
		timer.Reset(positiveJitter(next))
	}
}

type claimFunc func(context.Context, string) (client.PollReply, error)

func (r EventRunner) drain(ctx context.Context, worker Poller, credential string, claim claimFunc) (client.PollReply, error) {
	for ctx.Err() == nil {
		start := time.Now()
		reply, err := claim(ctx, credential)
		if err != nil || reply.Task == nil {
			return reply, err
		}
		r.Logger.Debug("task claimed", "claim_ms", time.Since(start).Milliseconds())
		err = worker.executeTask(ctx, credential, *reply.Task, wait)
		if err != nil && !errors.Is(err, client.ErrConflict) {
			return reply, err
		}
	}
	return client.PollReply{}, ctx.Err()
}
