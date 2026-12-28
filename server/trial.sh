#!/bin/bash
# tries a release and engine in a locked-in service beside the running one. prints why it fails.
# usage, as root: trial.sh <folder of the release> <folder of the engine>
set -Eeuo pipefail
export LC_ALL=C
release=$1 engine=$2
node=/opt/rzweb/node/bin/node
trap 'systemctl stop rzweb-trial 2>/dev/null || true; rm -f /run/rzweb-trial.json' EXIT
$node -e 'const { readFileSync, writeFileSync } = require("node:fs");
  const config = JSON.parse(readFileSync("/etc/rzweb/server.json", "utf8"));
  writeFileSync("/run/rzweb-trial.json", JSON.stringify({ ...config, listen: "/run/rzweb-trial/http.sock", store: "/run/rzweb-trial/store" }), { mode: 0o640 });'
chgrp rzweb /run/rzweb-trial.json
started=$(date +%s)
systemd-run --quiet --collect --unit rzweb-trial -p User=rzweb -p RuntimeDirectory=rzweb-trial -p RuntimeDirectoryMode=0700 -p PrivateNetwork=yes \
  -p RestrictAddressFamilies=AF_UNIX -p MemoryMax=600M -p Environment=RZWEB_WASM_DIR="$engine" \
  "$node" "$release/mcp/dist/host/index.js" --config /run/rzweb-trial.json
for ((second = 0; ; second++)); do
  ! curl --silent --fail --max-time 5 --output /dev/null --unix-socket /run/rzweb-trial/http.sock http://localhost/health || break
  systemctl is-active --quiet rzweb-trial && [ $second -lt 30 ] || {
    echo "it does not answer: $(journalctl -u rzweb-trial --since "@$started" -o cat | grep -v '^rzweb-trial.service\|^Started' | tail -n 8)"
    exit 1
  }
  sleep 1
done
"$node" "$(dirname "$0")/trial.mjs" /run/rzweb-trial/http.sock
