#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
version=${VERSION:-0.7.0}
printf '%s\n' "$version" | grep -Eq '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}(-[A-Za-z0-9.-]{1,24})?$'
mkdir -p dist
for arch in amd64 arm64; do
  CGO_ENABLED=0 GOOS=linux GOARCH="$arch" go build -trimpath -ldflags="-s -w -X main.version=$version" \
    -o "dist/vpshub-agent-linux-$arch" ./cmd/vpshub-agent
done
(cd dist && sha256sum vpshub-agent-linux-amd64 vpshub-agent-linux-arm64 > SHA256SUMS)
