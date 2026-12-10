#!/bin/sh
set -eu
umask 077

die() { printf '%s\n' "$*" >&2; exit 1; }
[ "$(id -u)" = 0 ] && [ -d /run/systemd/system ] || die 'Linux systemd and root are required.'
[ "$#" -eq 0 ] || die 'Usage: uninstall.sh'
exec 9>/run/lock/vpshub-agent.lock
flock -n 9 || die 'Another VPSHub Agent operation is running.'
bin=/usr/local/bin/vpshub-agent
state=/var/lib/vpshub-agent
config=/etc/vpshub-agent
unit=/etc/systemd/system/vpshub-agent.service
if [ -f "$state/identity.json" ]; then
  [ -x "$bin" ] && [ -f "$config/agent.env" ] || die 'Repair Agent files before attempting credential revocation.'
  backend=$(sed -n 's/^VPSHUB_BACKEND=//p' "$config/agent.env")
  rc=0
  if grep -qx 'User=root' "$unit" && grep -Eq 'ExecStart=.* --administrator$' "$unit"; then
    "$bin" revoke --backend "$backend" || rc=$?
  else
    runuser -u vpshub-agent -- "$bin" revoke --backend "$backend" || rc=$?
  fi
  [ "$rc" -eq 0 ] || [ "$rc" -eq 77 ] || die 'Backend revocation could not be confirmed. Local files were kept.'
fi
if [ -f "$unit" ]; then systemctl disable --now vpshub-agent.service; fi
rm -f "$unit" "$bin" "$config/agent.env" "$config/release.pub" "$state/identity.json" "$state/.enrollment.lock" "$state/mqtt.json"
rmdir "$config" "$state" 2>/dev/null || :
systemctl daemon-reload
printf 'VPSHub Agent uninstalled. Server and task history remain in VPSHub.\n'
