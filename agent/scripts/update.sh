#!/bin/sh
set -eu
umask 077

die() { printf '%s\n' "$*" >&2; exit 1; }
[ "$(id -u)" = 0 ] && [ -d /run/systemd/system ] || die 'Linux systemd and root are required.'
[ "$#" -eq 1 ] || die 'Usage: update.sh release-version'
version=$1
printf '%s\n' "$version" | grep -Eq '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}(-[A-Za-z0-9.-]{1,24})?$' || die 'Invalid release version.'
case "$(uname -m)" in x86_64) arch=amd64;; aarch64) arch=arm64;; *) die 'Unsupported architecture.';; esac
config=/etc/vpshub-agent
bin=/usr/local/bin/vpshub-agent
exec 9>/run/lock/vpshub-agent.lock
flock -n 9 || die 'Another VPSHub Agent operation is running.'
[ -x "$bin" ] && [ -f "$config/release.pub" ] || die 'Missing installed Agent or trusted release key.'
backend=$(sed -n 's/^VPSHUB_BACKEND=//p' "$config/agent.env")
releases=$(sed -n 's/^VPSHUB_RELEASES=//p' "$config/agent.env")
printf '%s\n' "$releases" | grep -Eq '^https://[A-Za-z0-9][A-Za-z0-9.:-]*(/[A-Za-z0-9._~/-]*)?$' || die 'Invalid configured release base.'
old=$("$bin" version)
[ "$old" != "$version" ] || { printf 'VPSHub Agent %s is already installed.\n' "$version"; exit 0; }
work=$(mktemp -d)
stage=$(mktemp /usr/local/bin/.vpshub-agent-XXXXXX)
backup=$(mktemp /usr/local/bin/.vpshub-backup-XXXXXX)
swapped=false
cleanup() {
  if [ "$swapped" = true ]; then
    mv -f "$backup" "$bin"
    systemctl restart vpshub-agent.service || printf 'Rollback restart failed. Check vpshub-agent.service.\n' >&2
  fi
  rm -f "$work/manifest" "$work/signature" "$work/binary" "$stage" "$backup"
  rmdir "$work"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
fetch() {
  curl --proto '=https' --fail --silent --show-error --connect-timeout 10 --max-time 120 --max-filesize "$3" -o "$2" "$1"
}
base=${releases%/}/v$version
fetch "$base/SHA256SUMS" "$work/manifest" 16384
fetch "$base/SHA256SUMS.sig" "$work/signature" 64
fetch "$base/vpshub-agent-linux-$arch" "$work/binary" 33554432
"$bin" verify-release "$config/release.pub" "$work/manifest" "$work/signature" "$work/binary"
install -m 0755 "$work/binary" "$stage"
[ "$("$stage" version)" = "$version" ] || die 'Signed binary version does not match requested release.'
cp -p "$bin" "$backup"
swapped=true
mv -f "$stage" "$bin"
if systemctl restart vpshub-agent.service; then
  for attempt in 1 2 3; do
    if systemctl is-active --quiet vpshub-agent.service &&
      runuser -u vpshub-agent -- "$bin" health --backend "$backend" &&
      systemctl is-active --quiet vpshub-agent.service; then
      swapped=false
      printf 'Updated VPSHub Agent from %s to %s.\n' "$old" "$version"
      exit 0
    fi
    sleep 2
  done
fi
die 'New version failed its service or authentication check. Restoring the previous binary.'
