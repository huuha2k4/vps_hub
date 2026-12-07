#!/bin/sh
set -eu
umask 077

die() { printf '%s\n' "$*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die 'Run the installer as root.'
[ "$(uname -s)" = Linux ] && [ -d /run/systemd/system ] || die 'Linux with running systemd is required.'
case "$(uname -m)" in x86_64) arch=amd64;; aarch64) arch=arm64;; *) die 'Unsupported CPU architecture.';; esac
for name in curl openssl sha256sum systemctl getent useradd runuser install flock; do
  command -v "$name" >/dev/null || die "Required system tool: $name"
done

bin=/usr/local/bin/vpshub-agent
state=/var/lib/vpshub-agent
config=/etc/vpshub-agent
unit=/etc/systemd/system/vpshub-agent.service
install -d -m 0755 /usr/local/bin
exec 9>/run/lock/vpshub-agent.lock
flock -n 9 || die 'Another VPSHub Agent operation is running.'
if [ -e "$bin" ] || [ -L "$bin" ]; then
  if [ -x "$bin" ] && [ ! -L "$bin" ] && [ -f "$config/agent.env" ] && getent passwd vpshub-agent >/dev/null; then
    printf 'Installed version: %s\n' "$(runuser -u vpshub-agent -- "$bin" version)"
    die 'Use update.sh to replace an installed agent.'
  fi
  die 'The target binary path already exists.'
fi
[ ! -e "$state/identity.json" ] && [ ! -e "$unit" ] || die 'An existing installation needs attention first.'

if [ "$#" -eq 4 ]; then backend=$1; releases=$2; version=$3; key=$4
elif [ "$#" -eq 0 ]; then
  printf 'Backend HTTPS origin: ' >&2; IFS= read -r backend </dev/tty
  printf 'Trusted release HTTPS base: ' >&2; IFS= read -r releases </dev/tty
  printf 'Release version (without v): ' >&2; IFS= read -r version </dev/tty
  printf 'Path to independently trusted Ed25519 public PEM: ' >&2; IFS= read -r key </dev/tty
else die 'Usage: install.sh [backend-https release-base-https version trusted-public-key.pem]'; fi
safe_url() { printf '%s\n' "$1" | grep -Eq '^https://[A-Za-z0-9][A-Za-z0-9.:-]*(/[A-Za-z0-9._~/-]*)?$'; }
safe_url "$backend" && safe_url "$releases" || die 'Use HTTPS origins without credentials or query strings.'
printf '%s\n' "$version" | grep -Eq '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}(-[A-Za-z0-9.-]{1,24})?$' || die 'Invalid release version.'
[ -f "$key" ] || die 'Trusted public key file is required.'
openssl pkey -pubin -in "$key" -text -noout | grep -q '^ED25519 Public-Key:' ||
  die 'Trusted release key must be an Ed25519 public key.'

work=$(mktemp -d)
stage=$(mktemp /usr/local/bin/.vpshub-agent-XXXXXX)
tty_state=''
trap 'if [ -n "$tty_state" ]; then stty "$tty_state" </dev/tty; fi; rm -f "$stage" "$work/manifest" "$work/signature" "$work/binary"; rmdir "$work"' EXIT
trap 'exit 1' HUP INT TERM
fetch() {
  curl --proto '=https' --fail --silent --show-error --connect-timeout 10 --max-time 120 --max-filesize "$3" -o "$2" "$1"
}
asset=vpshub-agent-linux-$arch
base=${releases%/}/v$version
fetch "$base/SHA256SUMS" "$work/manifest" 16384
fetch "$base/SHA256SUMS.sig" "$work/signature" 64
openssl pkeyutl -verify -pubin -inkey "$key" -rawin -in "$work/manifest" -sigfile "$work/signature" >/dev/null ||
  die 'Release signature did not verify.'
expected=$(awk -v asset="$asset" '$2==asset { print $1 }' "$work/manifest")
printf '%s\n' "$expected" | grep -Eq '^[0-9a-fA-F]{64}$' || die 'Missing or ambiguous asset checksum.'
[ "$(printf '%s' "$expected" | wc -l | tr -d ' ')" -eq 0 ] || die 'Ambiguous asset checksum.'
fetch "$base/$asset" "$work/binary" 33554432
printf '%s  %s\n' "$expected" "$work/binary" | sha256sum -c - >/dev/null
install -m 0755 "$work/binary" "$stage"
[ "$("$stage" version)" = "$version" ] || die 'Signed binary version does not match requested release.'

if ! getent passwd vpshub-agent >/dev/null; then
  nologin=$(command -v nologin || :)
  [ -n "$nologin" ] || die 'nologin is required for the agent service account.'
  useradd --system --user-group --home-dir "$state" --shell "$nologin" vpshub-agent
fi
[ "$(id -u vpshub-agent)" != 0 ] && [ "$(id -gn vpshub-agent)" = vpshub-agent ] ||
  die 'Existing service account is incompatible.'
install -d -o vpshub-agent -g vpshub-agent -m 0700 "$state"
install -d -m 0755 "$config"

printf 'One-time registration token: ' >&2
tty_state=$(stty -g </dev/tty)
stty -echo </dev/tty
IFS= read -r token </dev/tty
stty "$tty_state" </dev/tty
tty_state=''
printf '\n' >&2
printf '%s\n' "$token" | runuser -u vpshub-agent -- "$stage" register --backend "$backend" --identity "$state/identity.json"
unset token

mv -f "$stage" "$bin"
install -m 0644 "$key" "$config/release.pub"
printf 'VPSHUB_BACKEND=%s\nVPSHUB_RELEASES=%s\n' "$backend" "$releases" > "$config/agent.env"
chmod 0644 "$config/agent.env"
cat > "$unit" <<'UNIT'
[Unit]
Description=VPSHub Agent
Wants=network-online.target
After=network-online.target

[Service]
Type=exec
User=vpshub-agent
Group=vpshub-agent
Environment=PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin
EnvironmentFile=/etc/vpshub-agent/agent.env
ExecStart=/usr/local/bin/vpshub-agent run --backend ${VPSHUB_BACKEND}
Restart=on-failure
RestartSec=5
RestartPreventExitStatus=77
TimeoutStopSec=20
StateDirectory=vpshub-agent
StateDirectoryMode=0700
UMask=0077
NoNewPrivileges=yes
CapabilityBoundingSet=
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictSUIDSGID=yes

[Install]
WantedBy=multi-user.target
UNIT
chmod 0644 "$unit"
systemctl daemon-reload
systemctl enable --now vpshub-agent.service
systemctl is-active --quiet vpshub-agent.service
runuser -u vpshub-agent -- "$bin" health --backend "$backend"
printf 'VPSHub Agent %s installed and authenticated.\n' "$version"
