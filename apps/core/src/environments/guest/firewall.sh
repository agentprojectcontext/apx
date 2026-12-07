#!/bin/sh
set -eu
# Each table is replaced whole and atomically, never duplicated.
load() {
  if nft list table inet "$1" >/dev/null 2>&1; then
    { printf 'delete table inet %s\n' "$1"; cat "$2"; } | nft -f -
  else nft -f "$2"
  fi
}
load apx_computer /etc/apx-computer/egress.nft
# WSL mounts Windows drives under /mnt at each boot; only root goes past it.
chmod 700 /mnt
if [ -f /etc/apx-computer/agents.nft ]; then
  slices=$(grep -o 'user-[0-9]*\.slice' /etc/apx-computer/agents.nft | sort -u)
  # Empty user slices otherwise disappear immediately, invalidating nft's cgroup references.
  for slice in $slices; do
    install -d -m 755 "/etc/systemd/system/$slice.d"
    printf '[Unit]\nStopWhenUnneeded=no\n' > "/etc/systemd/system/$slice.d/apx-loopback.conf"
  done
  if [ -n "$slices" ]; then
    systemctl daemon-reload
    for slice in $slices; do systemctl start "$slice"; done
  fi
  load apx_loopback /etc/apx-computer/agents.nft
fi
