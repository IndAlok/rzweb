#!/bin/bash
# moves the server to the engine the published page pins, once rzweb-mirror has fetched it.
# a broken one is rolled back, noted in <version>/refused and only retried by another release.
set -Eeuo pipefail
export LC_ALL=C
here=$(realpath "$(dirname "$0")")
node=/opt/rzweb/node/bin/node
copies=/var/lib/rzweb-mirror
fail() { echo "the server keeps its engine: $*" >&2; exit 1; }
health() { curl --silent --max-time 10 --unix-socket /run/rzweb/http.sock http://localhost/health || true; }
sum() { sha256sum "$1/manifest.json" | cut -d' ' -f1; }

exec 9> /run/rzweb-update.lock
flock --nonblock 9 || { echo 'an update runs right now. the next look comes within the hour.'; exit 0; }
current=$(readlink /opt/rzweb/current)
[ -e "$current/mcp/dist/host/index.js" ] && [ -e $copies/pinned ] || exit 0
digest=$(head -c 65 $copies/pinned)
[[ $digest =~ ^[0-9a-f]{64}$ ]] || fail "$copies/pinned names no digest."
before=$(realpath "$current/engine") id=${digest:0:16}
[ "$(sum "$before")" != "$digest" ] || { rm -f "$current/refused"; exit 0; }
! grep -qs "^$digest" "$current/refused" || exit 0

runs() { [[ $(health) == '{"ok":true,'*"\"engine\":\"$(sum "$1")\""* ]]; }
runs "$before" || fail 'it is not well right now. rzweb state says more.'
[ "$(df --output=avail -BM /opt | tail -1 | tr -dc 0-9)" -ge 1000 ] || fail 'less than 1000 MB are free below /opt.'
[ "$(awk '/^MemAvailable/ { print int($2 / 1024) }' /proc/meminfo)" -ge 800 ] || { echo 'too little memory is free to try the new engine. the next look comes within the hour.'; exit 0; }

rm -rf /opt/rzweb/.update.*
work=$(mktemp -d /opt/rzweb/.update.XXXXXX)
trap 'rm -rf "$work"' EXIT
got=$work/.rzweb/engine folder=$current/engine-$id
mkdir -p "$got"
# read with that user's rights only, whatever lies there.
take() { setpriv --reuid rzweb-mirror --regid rzweb-mirror --clear-groups tar -C $copies/plain/engine -ch "$@" | tar -C "$got" -x --no-same-owner; }
take "$id"
[ "$(sum "$got/$id")" = "$digest" ] || fail "$copies has another engine than the pinned one."
$node -e 'const { later = {} } = JSON.parse(require("fs").readFileSync(process.argv[1]));
  process.stdout.write([...new Set(Object.values(later).map(({ sha256 }) => `data/${sha256}\n`))].join(""))' "$got/$id/manifest.json" > "$work/list"
[ ! -s "$work/list" ] || take --files-from=- < "$work/list"
echo "{\"url\":\"http://localhost\",\"manifest\":\"$digest\"}" > "$work/engine.json"
said=$(HOME=$work $node "$current/mcp/dist/fetchEngine.js" "$work/engine.json" 2>&1) || fail "the copy in $copies is damaged. $said"
[ ! -d "$got/data" ] || mv "$got/data" "$got/$id/data"
chmod -R u=rwX,go=rX "$got/$id"
rm -rf "$folder"
mv -T "$got/$id" "$folder"
sync -f "$folder"

refuse() {
  printf '%s %s\n' "$digest" "$(tr '\n' ' ' <<< "$1" | cut -c1-600)" > "$current/refused"
  rm -rf "$folder"
  echo "the engine $id does not work here, the server keeps $(basename "$before"): $1"
  exit 0
}
said=$(bash "$here/trial.sh" "$current" "$folder" 2>&1) || refuse "$said"

flock --unlock 9
end=$((SECONDS + 3600))
until [[ $(health) == *'"busy":false'* ]] || [ $SECONDS -ge $end ]; do sleep 5; done
flock --nonblock 9 && [ "$(readlink /opt/rzweb/current)" = "$current" ] && [ -d "$folder" ] || { echo 'an update came first. the next look comes within the hour.'; exit 0; }

move() {
  local second
  ln -sfn "$(basename "$1")" "$current/engine.new"
  mv -T "$current/engine.new" "$current/engine"
  systemctl restart rzweb || true
  for ((second = 0; second < 30; second++)); do
    ! runs "$1" || return 0
    sleep 1
  done
  return 1
}
started=$(date +%s)
if ! move "$folder"; then
  said="the server did not start with it: $(journalctl -u rzweb --since "@$started" -p info -o cat | tail -n 3)"
  move "$before" || { rm -rf "$work"; fail "the engine $id did not work, and with $(basename "$before") it does not start again either. journalctl -u rzweb -n 50 says why."; }
  refuse "$said"
fi
rm -f "$current/refused"
for one in "$current"/engine-*; do [ "$one" = "$folder" ] || rm -rf "$one"; done
echo "the server runs the engine $id now."
