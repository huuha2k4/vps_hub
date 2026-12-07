package logging

import (
	"log/slog"
	"os"
)

func New() *slog.Logger {
	options := &slog.HandlerOptions{Level: slog.LevelInfo}
	if os.Getenv("VPSHUB_AGENT_LOG_LEVEL") == "debug" {
		options.Level = slog.LevelDebug
	}
	return slog.New(slog.NewJSONHandler(os.Stderr, options))
}
