#!/bin/sh
set -eu
umask 077

DEFAULT_BACKEND="https://api-vps.huuha.tech"
DEFAULT_RELEASES="https://github.com/huuha2k4/vps_hub/releases/download"
DEFAULT_VERSION="0.2.1"

# Trusted Ed25519 public key (PEM) used to verify SHA256SUMS.sig.
EMBEDDED_RELEASE_PUBKEY='-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEASRXlrRtfvpS8eJPWBfwP+LX9KWyCLCJBW79BuchW0jY=
-----END PUBLIC KEY-----'

BIN_PATH=/usr/local/bin/vpshub-agent
STATE_DIR=/var/lib/vpshub-agent
CONFIG_DIR=/etc/vpshub-agent
UNIT_PATH=/etc/systemd/system/vpshub-agent.service
LOCK_FILE=/run/lock/vpshub-agent.lock
ROLLBACK_PATH=/usr/local/bin/.vpshub-agent-rollback

die() { printf 'Error: %s\n' "$*" >&2; exit 1; }
info() { printf '%s\n' "$*"; }

usage() {
  cat <<'EOF'
VPSHub Agent Installer

Usage:
  sudo sh /tmp/vpshub-install.sh [options]

Options:
  --backend <url>     Backend URL (default: https://api-vps.huuha.tech)
  --releases <url>    Release base HTTPS URL (default: GitHub Releases)
  --version <ver>     Agent version without leading v (auto-detected from Backend)
  --pubkey <path>     Path to trusted Ed25519 public key PEM
  --update            Update an existing VPSHub Agent installation
  --reinstall         Re-install and re-register (keeps existing config if revoking)
  --uninstall         Revoke Agent on Backend and remove VPSHub Agent files
  -h, --help          Show this help message
EOF
}

mode="install"
backend="${VPSHUB_BACKEND:-$DEFAULT_BACKEND}"
releases="${VPSHUB_RELEASES:-$DEFAULT_RELEASES}"
version="${VPSHUB_VERSION:-}"
pubkey_file="${VPSHUB_RELEASE_PUBKEY:-}"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --backend)
      [ "$#" -ge 2 ] || die "--backend requires a URL"
      backend=$2; shift 2 ;;
    --releases)
      [ "$#" -ge 2 ] || die "--releases requires a URL"
      releases=$2; shift 2 ;;
    --version)
      [ "$#" -ge 2 ] || die "--version requires a version string"
      version=$2; shift 2 ;;
    --pubkey)
      [ "$#" -ge 2 ] || die "--pubkey requires a file path"
      pubkey_file=$2; shift 2 ;;
    --update)
      mode="update"; shift ;;
    --reinstall)
      mode="reinstall"; shift ;;
    --uninstall)
      mode="uninstall"; shift ;;
    -h|--help)
      usage; exit 0 ;;
    *)
      die "Unknown option: $1 (use --help for usage)" ;;
  esac
done

[ "$(id -u)" = 0 ] || die 'Run the installer as root (sudo sh /tmp/vpshub-install.sh).'
[ "$(uname -s)" = Linux ] && [ -d /run/systemd/system ] || die 'Linux with running systemd is required.'

for tool in curl openssl sha256sum systemctl getent useradd runuser install flock mktemp sed awk sync; do
  command -v "$tool" >/dev/null || die "Required system tool not found: $tool"
done

case "$(uname -m)" in
  x86_64|amd64) arch=amd64 ;;
  aarch64|arm64) arch=arm64 ;;
  *) die "Unsupported CPU architecture: $(uname -m)" ;;
esac

safe_backend_url() {
  printf '%s\n' "$1" | grep -Eq '^(https://|http://(localhost|127\.0\.0\.1)(:[0-9]+)?)[A-Za-z0-9.:_~/-]*$'
}
safe_https_url() {
  printf '%s\n' "$1" | grep -Eq '^https://[A-Za-z0-9][A-Za-z0-9.:-]*(/[A-Za-z0-9._~/-]*)?$'
}
valid_version() {
  printf '%s\n' "$1" | grep -Eq '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}(-[A-Za-z0-9.-]{1,24})?$'
}

install -d -m 0755 /usr/local/bin /run/lock
exec 9>"$LOCK_FILE"
flock -n 9 || die 'Another VPSHub Agent operation is running.'

restore_previous() {
  [ -f "$ROLLBACK_PATH" ] && [ ! -L "$ROLLBACK_PATH" ] && [ -x "$ROLLBACK_PATH" ] || return 1
  mv -f "$ROLLBACK_PATH" "$BIN_PATH" && sync -f "$BIN_PATH" && systemctl restart vpshub-agent.service
}

if [ -e "$ROLLBACK_PATH" ] || [ -L "$ROLLBACK_PATH" ]; then
  info 'Recovering the previous VPSHub Agent after an interrupted update...'
  restore_previous || die 'Recovery failed. Check vpshub-agent.service before retrying.'
fi

do_uninstall() {
  if [ -f "$STATE_DIR/identity.json" ]; then
    [ -x "$BIN_PATH" ] && [ -f "$CONFIG_DIR/agent.env" ] || die 'Missing Agent binary or config for credential revocation.'
    cfg_backend=$(sed -n 's/^VPSHUB_BACKEND=//p' "$CONFIG_DIR/agent.env")
    rc=0
    runuser -u vpshub-agent -- "$BIN_PATH" revoke --backend "${cfg_backend:-$backend}" || rc=$?
    [ "$rc" -eq 0 ] || [ "$rc" -eq 77 ] || die 'Backend revocation could not be confirmed. Local files were kept.'
  fi
  if [ -f "$UNIT_PATH" ]; then
    systemctl disable --now vpshub-agent.service || :
  fi
  rm -f "$UNIT_PATH" "$BIN_PATH" "$CONFIG_DIR/agent.env" "$CONFIG_DIR/release.pub" \
    "$STATE_DIR/identity.json" "$STATE_DIR/.enrollment.lock" "$STATE_DIR/mqtt.json"
  rmdir "$CONFIG_DIR" "$STATE_DIR" 2>/dev/null || :
  systemctl daemon-reload
  info 'VPSHub Agent uninstalled. Server and task history remain in VPSHub.'
}

if [ "$mode" = "uninstall" ]; then
  do_uninstall
  exit 0
fi

backend=${backend%/}
releases=${releases%/}
safe_backend_url "$backend" || die "Invalid Backend URL: $backend"
safe_https_url "$releases" || die "Release base URL must use HTTPS without credentials or query strings."

resolve_version() {
  if [ -n "$version" ]; then
    valid_version "$version" || die "Invalid Agent version: $version"
    return
  fi
  proto_arg="--proto =https"
  case "$backend" in http://*) proto_arg="--proto =http,https" ;; esac
  meta=$(curl $proto_arg --fail --silent --connect-timeout 8 --max-time 15 "${backend}/api/agent/version" 2>/dev/null || :)
  detected=$(printf '%s' "$meta" | tr '\r\n' '  ' | sed -n 's/.*"latestVersion"[[:space:]]*:[[:space:]]*"\([0-9][^"]*\)".*/\1/p' | head -n 1)
  if [ -n "$detected" ] && valid_version "$detected"; then
    version=$detected
  elif [ "$mode" = update ]; then
    die 'Backend did not report a verified version. Retry later or specify a signed release with --version.'
  else
    version=$DEFAULT_VERSION
  fi
}

prepare_pubkey() {
  out_path=$1
  if [ -n "$pubkey_file" ]; then
    [ -f "$pubkey_file" ] || die "Public key file not found: $pubkey_file"
    cp "$pubkey_file" "$out_path"
  elif [ -f "$CONFIG_DIR/release.pub" ] && [ "$mode" = "update" ]; then
    cp "$CONFIG_DIR/release.pub" "$out_path"
  else
    printf '%s\n' "$EMBEDDED_RELEASE_PUBKEY" > "$out_path"
  fi
  openssl pkey -pubin -in "$out_path" -text -noout 2>/dev/null | grep -q '^ED25519 Public-Key:' ||
    die 'Trusted release key must be an Ed25519 public key.'
}

fetch_release_asset() {
  curl --proto '=https' --location --fail --silent --show-error \
    --connect-timeout 10 --max-time 120 --max-filesize "$3" -o "$2" "$1"
}

check_connectivity() {
  target_backend=$1
  info 'Checking Backend connectivity...'
  runuser -u vpshub-agent -- "$BIN_PATH" health --backend "$target_backend" ||
    die 'Agent failed Backend health check. Check journalctl -u vpshub-agent.service.'
  info 'Backend authentication confirmed. Check journalctl -u vpshub-agent.service for transport events.'
}

if [ "$mode" = "update" ]; then
  [ -x "$BIN_PATH" ] && [ -f "$CONFIG_DIR/agent.env" ] || die 'VPSHub Agent is not installed. Run without --update first.'
  cfg_backend=$(sed -n 's/^VPSHUB_BACKEND=//p' "$CONFIG_DIR/agent.env")
  cfg_releases=$(sed -n 's/^VPSHUB_RELEASES=//p' "$CONFIG_DIR/agent.env")
  [ -n "$cfg_backend" ] && backend=$cfg_backend
  [ -n "$cfg_releases" ] && releases=$cfg_releases
  backend=${backend%/}
  releases=${releases%/}
  safe_backend_url "$backend" || die 'Invalid configured Backend URL.'
  safe_https_url "$releases" || die 'Invalid configured release URL.'
  explicit_version=$version
  resolve_version
  old_ver=$("$BIN_PATH" version || echo "unknown")
  if [ "$old_ver" = "$version" ]; then
    info "VPSHub Agent $version is already installed."
    exit 0
  fi
  if [ -z "$explicit_version" ] && valid_version "$old_ver" &&
    awk -v installed="${old_ver%%-*}" -v available="${version%%-*}" 'BEGIN {
      split(installed, current, "."); split(available, target, ".");
      for (i = 1; i <= 3; i++) if (current[i]+0 != target[i]+0) exit !(current[i]+0 > target[i]+0);
      exit 1;
    }'; then
    die "Installed Agent $old_ver is newer than the published version $version."
  fi

  work=$(mktemp -d)
  stage=$(mktemp /usr/local/bin/.vpshub-agent-XXXXXX)
  backup=$(mktemp /usr/local/bin/.vpshub-backup-XXXXXX)
  cleanup_update() {
    if [ -f "$ROLLBACK_PATH" ]; then
      restore_previous || printf 'Rollback could not restart VPSHub Agent. Check vpshub-agent.service.\n' >&2
    fi
    rm -rf "$work" "$stage" "$backup"
  }
  trap cleanup_update EXIT
  trap 'exit 1' HUP INT TERM

  prepare_pubkey "$work/release.pub"
  asset="vpshub-agent-linux-$arch"
  base="${releases}/v${version}"
  info "Downloading VPSHub Agent $version ($arch)..."
  fetch_release_asset "$base/SHA256SUMS" "$work/manifest" 16384
  fetch_release_asset "$base/SHA256SUMS.sig" "$work/signature" 64
  fetch_release_asset "$base/$asset" "$work/binary" 33554432
  "$BIN_PATH" verify-release "$work/release.pub" "$work/manifest" "$work/signature" "$work/binary"
  install -m 0755 "$work/binary" "$stage"
  [ "$("$stage" version)" = "$version" ] || die 'Signed binary version does not match requested release.'

  cp -p "$BIN_PATH" "$backup"
  mv -f "$backup" "$ROLLBACK_PATH"
  sync -f "$ROLLBACK_PATH"
  mv -f "$stage" "$BIN_PATH"
  if systemctl restart vpshub-agent.service; then
    for attempt in 1 2 3; do
      if systemctl is-active --quiet vpshub-agent.service &&
        runuser -u vpshub-agent -- "$BIN_PATH" health --backend "$backend" &&
        systemctl is-active --quiet vpshub-agent.service; then
        sync -f "$BIN_PATH"
        rm -f "$ROLLBACK_PATH"
        sync -f "$BIN_PATH"
        info "Updated VPSHub Agent from $old_ver to $version."
        exit 0
      fi
      sleep 2
    done
  fi
  die 'Updated binary failed health check. Restoring the previous version.'
fi

# Handle existing installation on fresh install or --reinstall
if [ -e "$BIN_PATH" ] || [ -L "$BIN_PATH" ] || [ -e "$STATE_DIR/identity.json" ] || [ -e "$UNIT_PATH" ]; then
  if [ "$mode" = "reinstall" ]; then
    info 'Removing previous VPSHub Agent installation...'
    do_uninstall
  else
    installed_ver=""
    if [ -x "$BIN_PATH" ]; then
      installed_ver=$("$BIN_PATH" version 2>/dev/null || :)
    fi
    die "VPSHub Agent ${installed_ver:+(v$installed_ver) }is already installed. Use --update to upgrade, --reinstall to re-enroll, or --uninstall to remove."
  fi
fi

resolve_version
info "Installing VPSHub Agent v$version ($arch) for $backend..."

work=$(mktemp -d)
stage=$(mktemp /usr/local/bin/.vpshub-agent-XXXXXX)
tty_state=''
cleanup_install() {
  if [ -n "$tty_state" ]; then stty "$tty_state" </dev/tty 2>/dev/null || :; fi
  rm -rf "$work" "$stage"
}
trap cleanup_install EXIT
trap 'exit 1' HUP INT TERM

prepare_pubkey "$work/release.pub"
asset="vpshub-agent-linux-$arch"
base="${releases}/v${version}"
fetch_release_asset "$base/SHA256SUMS" "$work/manifest" 16384
fetch_release_asset "$base/SHA256SUMS.sig" "$work/signature" 64
openssl pkeyutl -verify -pubin -inkey "$work/release.pub" -rawin -in "$work/manifest" -sigfile "$work/signature" >/dev/null ||
  die 'Release signature verification failed.'

expected=$(awk -v asset="$asset" '$2==asset { print $1 }' "$work/manifest")
printf '%s\n' "$expected" | grep -Eq '^[0-9a-fA-F]{64}$' || die 'Missing or ambiguous asset checksum.'
[ "$(printf '%s' "$expected" | wc -l | tr -d ' ')" -eq 0 ] || die 'Ambiguous asset checksum.'

fetch_release_asset "$base/$asset" "$work/binary" 33554432
printf '%s  %s\n' "$expected" "$work/binary" | sha256sum -c - >/dev/null || die 'Binary checksum verification failed.'
install -m 0755 "$work/binary" "$stage"
[ "$("$stage" version)" = "$version" ] || die 'Signed binary version does not match requested release.'

if ! getent passwd vpshub-agent >/dev/null; then
  nologin=$(command -v nologin || :)
  [ -n "$nologin" ] || die 'nologin is required for the vpshub-agent service account.'
  useradd --system --user-group --home-dir "$STATE_DIR" --shell "$nologin" vpshub-agent
fi
[ "$(id -u vpshub-agent)" != 0 ] && [ "$(id -gn vpshub-agent)" = vpshub-agent ] ||
  die 'Existing vpshub-agent service account is incompatible.'

install -d -o vpshub-agent -g vpshub-agent -m 0700 "$STATE_DIR"
install -d -m 0755 "$CONFIG_DIR"

printf 'Enter one-time registration token (input hidden): ' >&2
tty_state=$(stty -g </dev/tty)
stty -echo </dev/tty
IFS= read -r token </dev/tty
stty "$tty_state" </dev/tty
tty_state=''
printf '\n' >&2

[ -n "$token" ] || die 'Registration token is required.'
printf '%s\n' "$token" | runuser -u vpshub-agent -- "$stage" register --backend "$backend" --identity "$STATE_DIR/identity.json"
unset token

mv -f "$stage" "$BIN_PATH"
install -m 0644 "$work/release.pub" "$CONFIG_DIR/release.pub"
printf 'VPSHUB_BACKEND=%s\nVPSHUB_RELEASES=%s\n' "$backend" "$releases" > "$CONFIG_DIR/agent.env"
chmod 0644 "$CONFIG_DIR/agent.env"

cat > "$UNIT_PATH" <<'UNIT'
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
chmod 0644 "$UNIT_PATH"

systemctl daemon-reload
systemctl enable --now vpshub-agent.service
systemctl is-active --quiet vpshub-agent.service || die 'vpshub-agent.service failed to start.'

check_connectivity "$backend"
info "VPSHub Agent v$version installed, enabled, and authenticated."
