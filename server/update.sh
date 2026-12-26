#!/bin/bash
# rzweb update <archive> <sha-256> : tries a new version beside the running one, puts it in place and goes back by itself
# when something that worked before does not work any more.
set -Eeuo pipefail
export LC_ALL=C
fail() { printf 'update: %s\n' "$*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || fail 'run this as root.'
archive=${1:?rzweb update <archive> <sha-256>}
digest=${2:?rzweb update <archive> <sha-256>. server/pack.sh prints it}
# shellcheck disable=SC1091
. /etc/rzweb/install.conf
node=/opt/rzweb/node/bin/node
before=$(readlink /opt/rzweb/current) || fail 'nothing is installed yet. use install.sh.'
older=$(readlink /opt/rzweb/previous || true)

exec 9> /run/rzweb-update.lock
flock --nonblock 9 || fail 'another update runs right now.'
rm -rf /opt/rzweb/.update.*
work=$(mktemp -d /opt/rzweb/.update.XXXXXX)
trap 'systemctl stop rzweb-trial 2>/dev/null || true; rm -rf "$work" /run/rzweb-trial.json' EXIT
# what is compared is what gets unpacked, whoever may write to the archive.
cp -- "$archive" "$work/archive"
echo "$digest  $work/archive" | sha256sum --check --status 2>/dev/null || fail "$archive is not the file with this digest. nothing changed."
tar -xzf "$work/archive" -C "$work" --strip-components=1 --no-same-owner
rm "$work/archive"
chmod 0755 "$work"
[ -s "$work/VERSION" ] && [ -f "$work/server/install.sh" ] || fail 'this archive is not a release of the server. nothing changed.'
version=$(cat "$work/VERSION")
# this version is in place already. an interrupted update ends here.
[ "/opt/rzweb/$version" != "$before" ] || { bash "$before/server/install.sh"; exit; }

# the new program answers in a place of its own before it gets the work.
if [ -e "$work/mcp/dist/host/index.js" ]; then
  $node -e 'const { readFileSync, writeFileSync } = require("node:fs");
    const config = JSON.parse(readFileSync("/etc/rzweb/server.json", "utf8"));
    writeFileSync("/run/rzweb-trial.json", JSON.stringify({ ...config, listen: "/run/rzweb-trial/http.sock", store: "/run/rzweb-trial/store" }), { mode: 0o640 });'
  chgrp rzweb /run/rzweb-trial.json
  started=$(date +%s)
  systemd-run --quiet --collect --unit rzweb-trial -p User=rzweb -p RuntimeDirectory=rzweb-trial -p RuntimeDirectoryMode=0700 -p PrivateNetwork=yes \
    -p RestrictAddressFamilies=AF_UNIX -p MemoryMax=600M -p Environment=RZWEB_WASM_DIR="$work/engine" \
    "$node" "$work/mcp/dist/host/index.js" --config /run/rzweb-trial.json
  for ((second = 0; ; second++)); do
    ! curl --silent --fail --max-time 5 --output /dev/null --unix-socket /run/rzweb-trial/http.sock http://localhost/health || break
    systemctl is-active --quiet rzweb-trial && [ $second -lt 30 ] ||
      fail "version $version does not answer. nothing changed. it says: $(journalctl -u rzweb-trial --since "@$started" -o cat | grep -v '^rzweb-trial.service\|^Started' | tail -n 8)"
    sleep 1
  done
  systemctl stop rzweb-trial
fi

faults() { "$node" "$1/server/check.mjs" "$NAME" "$CERTIFICATE" "$2" | sed 's/:.*//' | sort || true; }
known=$(faults "$before" 0)
status=0
bash "$work/server/install.sh" || status=$?
if [ $status = 0 ]; then
  echo "version $version runs."
elif [ $status = 1 ] && [ -z "$(comm -13 <(echo "$known") <(faults "$work" 30))" ]; then
  echo "version $version runs. what is listed above was open before."
else
  echo "version $version does not work here. going back to $(basename "$before")." >&2
  bash "$before/server/install.sh" || echo "that has to be mended by hand. $before/server/install.sh can run again at any time." >&2
  if [ -n "$older" ]; then ln -sfn "$older" /opt/rzweb/previous; else rm -f /opt/rzweb/previous; fi
  rm -rf "/opt/rzweb/${version:?}"
  exit 1
fi

# the running version, the one before it, and the node of both.
keep=$(printf '%s\n' "/opt/rzweb/$version" "$before"; for one in "/opt/rzweb/$version" "$before"; do
  sed -n 's,.*/\(node-.*\)\.tar\.xz$,/opt/rzweb/\1,p' "$one/server/node.pin"
done)
for folder in /opt/rzweb/*/; do
  folder=${folder%/}
  [ -L "$folder" ] || grep -qxF "$folder" <<< "$keep" || { rm -rf "$folder"; echo "removed $folder"; }
done
