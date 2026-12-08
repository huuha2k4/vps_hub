package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"syscall"
	"time"

	"vpshub/agent/internal/client"
	"vpshub/agent/internal/config"
	"vpshub/agent/internal/executor"
	"vpshub/agent/internal/logging"
	"vpshub/agent/internal/registration"
	"vpshub/agent/internal/transport"
	"vpshub/agent/internal/updater"
)

var version = "0.4.1"

func run(ctx context.Context, args []string) error {
	if len(args) == 0 {
		return errors.New("use run, register, health, revoke, version or verify-release")
	}
	mode := args[0]
	if mode == "version" && len(args) == 1 {
		fmt.Println(version)
		return nil
	}
	if mode == "verify-release" {
		if len(args) != 5 {
			return errors.New("provide key, manifest, signature and binary paths")
		}
		return updater.Verify(args[1], args[2], args[3], args[4], "vpshub-agent-linux-"+runtime.GOARCH)
	}
	flags := flag.NewFlagSet(mode, flag.ContinueOnError)
	flags.SetOutput(os.Stderr)
	endpoint := flags.String("backend", "", "HTTPS backend origin")
	state := flags.String("identity", "/var/lib/vpshub-agent/identity.json", "protected identity file")
	defaultTransport := os.Getenv("VPSHUB_AGENT_TRANSPORT")
	if defaultTransport == "" {
		defaultTransport = "auto"
	}
	preference := flags.String("transport", defaultTransport, "auto, mqtt, redis or postgres")
	if flags.Parse(args[1:]) != nil || flags.NArg() != 0 {
		return errors.New("invalid agent arguments")
	}
	backend, err := client.New(*endpoint)
	if err != nil {
		return err
	}
	backend.Version = version
	if mode == "register" {
		return registration.Register(ctx, backend, *state, version, os.Stdin)
	}
	identity, err := config.Load(*state)
	if err != nil {
		return err
	}
	switch mode {
	case "run":
		log := logging.New()
		log.Info("agent started", "version", version)
		startup, cancel := context.WithTimeout(ctx, 4*time.Second)
		startupErr := backend.Startup(startup, identity.Credential)
		cancel()
		if errors.Is(startupErr, client.ErrUnauthorized) {
			return startupErr
		}
		runTask := executor.New(version, *state).Execute
		switch *preference {
		case "auto", "mqtt":
			cache := filepath.Join(filepath.Dir(*state), "mqtt.json")
			settings := transport.LoadMQTT(cache, identity.AgentID)
			var err error
			if settings.BrokerURL == "" {
				settings, err = backend.MQTT(ctx, identity.Credential)
				if err == nil && transport.SaveMQTT(cache, settings) != nil {
					log.Warn("could not persist MQTT settings")
				}
			}
			if errors.Is(err, client.ErrUnauthorized) {
				return err
			}
			if !errors.Is(err, client.ErrRejected) {
				return (transport.EventRunner{Backend: backend, Execute: runTask, Logger: log, CachePath: cache}).Run(ctx, identity.AgentID, identity.Credential, settings)
			}
		case "redis", "postgres":
		default:
			return errors.New("invalid agent transport preference")
		}
		return (transport.Poller{Backend: backend, Execute: runTask, Logger: log}).Run(ctx, identity.Credential)
	case "health":
		return backend.Heartbeat(ctx, identity.Credential)
	case "revoke":
		return backend.Revoke(ctx, identity.Credential)
	default:
		return errors.New("unknown agent command")
	}
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	err := run(ctx, os.Args[1:])
	stop()
	if err != nil {
		logging.New().Error("agent operation stopped", "reason", err.Error())
		if errors.Is(err, client.ErrUnauthorized) {
			os.Exit(77)
		}
		os.Exit(1)
	}
}
