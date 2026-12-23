#!/bin/bash
set -uo pipefail
export LC_ALL=C
[ "$(id -u)" = 0 ] || { echo 'run this as root.' >&2; exit 2; }
# shellcheck disable=SC1091
. /etc/rzweb/install.conf
node=/opt/rzweb/node/bin/node
bad=()
row() { printf '%-13s %s\n' "$@"; }
shown() { systemctl show --value --property "$2" "$1"; }
mib() { [[ $1 =~ ^[0-9]+$ ]] && echo $(($1 / 1048576)) || echo '?'; }
size() { du -shc "$@" 2> /dev/null | tail -1 | cut -f1; }

row version "$(basename "$(readlink /opt/rzweb/current)") (before: $(basename "$(readlink /opt/rzweb/previous || echo none)")), node $($node --version)"

# ask the running process for its rights, the unit file only states the wish.
rights() {
  local pid=$1 missing=()
  [ "$(readlink "/proc/$pid/ns/net")" != "$(readlink /proc/1/ns/net)" ] || missing+=('a network of its own')
  [ "$(readlink "/proc/$pid/ns/mnt")" != "$(readlink /proc/1/ns/mnt)" ] || missing+=('a read-only system')
  grep -q '^Seccomp:.2' "/proc/$pid/status" || missing+=('a filter for system calls')
  grep -q '^NoNewPrivs:.1' "/proc/$pid/status" || missing+=('no new rights')
  grep -q '^CapBnd:.0*$' "/proc/$pid/status" || missing+=('no capabilities')
  local IFS=,
  [ ${#missing[@]} = 0 ] || printf '%s' "without: ${missing[*]}"
}
for unit in nginx rzweb rzweb-lab; do
  state=$(shown $unit ActiveState) pid=$(shown $unit MainPID) text=
  if [ "$state" = active ]; then
    text="since $(shown $unit ActiveEnterTimestamp), $(mib "$(shown $unit MemoryCurrent)") MiB now, $(mib "$(shown $unit MemoryPeak)") MiB at most, started again $(shown $unit NRestarts) times"
    if [ $unit != nginx ]; then
      less=$(rights "$pid")
      [ -z "$less" ] || { text+=", $less"; bad+=("$unit runs $less"); }
      grep -q " /var/lib/$unit [^ ]*noexec" "/proc/$pid/mountinfo" || text+=', without the ban on running its files (see docs/server.md)'
    fi
  elif [ $unit = rzweb-lab ]; then
    state=closed
  elif [ $unit = rzweb ] && [ ! -e /opt/rzweb/current/mcp/dist/host/index.js ]; then
    state='not part of this version'
  else
    bad+=("$unit does not run. journalctl -u $unit -n 50 says why")
  fi
  row $unit "$state ${text}"
done
if [ -S /run/rzweb/http.sock ]; then
  health=$(curl --silent --max-time 10 --unix-socket /run/rzweb/http.sock http://localhost/health || echo 'no answer')
  row health "$health"
  [[ $health != *'"disk_full":true'* ]] || bad+=('the server takes no new files, because the disk has less room than disk_reserve_mb keeps free')
  # shellcheck disable=SC2016
  killed=$(awk '$1 == "oom_kill" { print $2 }' "/sys/fs/cgroup$(shown rzweb ControlGroup)/memory.events" 2>/dev/null)
  [ "${killed:-0}" = 0 ] || row 'out of memory' "$killed engines were ended since the start"
fi

read -r total free swap swapfree < <(awk '/^MemTotal/ {t=$2} /^MemAvailable/ {a=$2} /^SwapTotal/ {s=$2} /^SwapFree/ {f=$2} END {print int(t/1024), int(a/1024), int(s/1024), int(f/1024)}' /proc/meminfo)
row memory "$free of $total MiB free, $swapfree of $swap MiB swap free, load $(cut -d' ' -f1-3 /proc/loadavg)"
[ "$free" -ge 300 ] || bad+=("only $free MiB of memory are free")
read -r size used share < <(df --output=size,used,pcent -BM / | tail -1 | tr -d 'M%')
row disk "$used of $size MiB used: accounts $(size /var/lib/rzweb), engines $(size /var/lib/rzweb-mirror), lab $(size /var/lib/rzweb-lab), versions $(size /opt/rzweb), journal $(size /var/log/journal)"
[ "$share" -lt 85 ] || bad+=("the disk is $share % full")

file=$(sed -n 's/^ *ssl_certificate \(.*\);/\1/p' /etc/rzweb/nginx.conf)
until=$(date -d "$(openssl x509 -noout -enddate -in "$file" | cut -d= -f2)" +%s)
days=$(((until - $(date +%s)) / 86400))
row certificate "$(openssl x509 -noout -issuer -nameopt multiline -in "$file" | sed -n 's/ *organizationName *= //p;t;s/ *commonName *= //p' | head -1), ends in $days days"
[ $days -ge 14 ] || bad+=("the certificate ends in $days days. journalctl -u certbot says why it was not renewed")

updated=$(stat -c %Y /var/lib/apt/periodic/unattended-upgrades-stamp 2>/dev/null || echo 0)
row updates "last run $([ "$updated" = 0 ] && echo never || date -d "@$updated" '+%F %H:%M')"
[ $(($(date +%s) - updated)) -lt 259200 ] || [ "$(cut -d. -f1 /proc/uptime)" -lt 259200 ] || bad+=('the daily security updates did not run for three days. see systemctl status apt-daily-upgrade.timer')

engines=$(find /var/lib/rzweb-mirror/plain/engine -mindepth 1 -maxdepth 1 ! -name data -printf '%f %TY-%Tm-%Td, ' 2>/dev/null) look=$(shown rzweb-mirror ExecMainExitTimestamp)
row engines "${engines:-none, }last look ${look:-never}"
[ "$(shown rzweb-mirror Result)" = success ] || bad+=("$(journalctl _SYSTEMD_UNIT=rzweb-mirror.service -n 1 -o cat)")

refused=/opt/rzweb/current/refused
if [ -s $refused ] && [ "$(cut -d' ' -f1 $refused)" = "$(cat /var/lib/rzweb-mirror/pinned 2>/dev/null)" ]; then
  bad+=("the server keeps its engine, because the page's new one ($(cut -c1-16 $refused)) does not work here: $(cut -d' ' -f2- $refused)")
fi

doors=$(ss -Hltn | awk '{print $4}' | grep -vE '^(127\.|\[::1\])' | sed 's/.*://' | sort -un | paste -sd' ')
row 'open ports' "$doors$(sshd -T 2>/dev/null | grep -qi '^passwordauthentication yes' && echo ', ssh takes passwords')"
nft list table inet rzweb > /dev/null 2>&1 || bad+=('the firewall is off. systemctl status rzweb-firewall says why')

errors=$(journalctl --since -24h --priority err --output short-iso --no-pager --quiet 2>/dev/null | tail -8)
[ -z "$errors" ] || { echo; echo 'errors of the last 24 hours:'; echo "$errors"; }
# containers can't mount everything, and nothing here needs those mounts.
failed=$(systemctl list-units --failed --type service,socket,timer --plain --no-legend | awk '{print $1}' | paste -sd' ')
[ -z "$failed" ] || bad+=("failed: $failed")
while read -r line; do [ -z "$line" ] || bad+=("$line"); done < <($node /opt/rzweb/current/server/check.mjs "$NAME" "$CERTIFICATE")

if [ ${#bad[@]} -gt 0 ]; then
  printf '\nwrong:\n'
  printf -- '- %s\n' "${bad[@]}"
  exit 1
fi
printf '\nall is well.\n'
