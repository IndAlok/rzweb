#!/bin/bash
# sets up an empty ubuntu 24.04 and tries what docs/server.md promises. only for a throwaway machine.
# usage, as root: server/test/machine.sh <archive of server/pack.sh>. container.sh makes such a machine.
set -Eeuo pipefail
export LC_ALL=C
trap 'echo "not ok: line $LINENO: $BASH_COMMAND" >&2; cat /tmp/said >&2 2>/dev/null || true; journalctl -b -n 80 -o short-iso -u nginx -u rzweb -u rzweb-firewall -u rzweb-mirror -u rzweb-engine -u apt-daily-upgrade >&2; ss -ltnp >&2' ERR
archive=$(realpath "$1") tests=$(realpath "$(dirname "$0")")
[ ! -e /etc/rzweb ] || { echo 'this machine is in use already.' >&2; exit 2; }
work=$(mktemp -d)
trap 'rm -rf "$work"; ip netns del outside 2>/dev/null || true' EXIT
cd "$work"

ok() { echo "ok $*"; }
sum() { sha256sum "$1" | cut -d' ' -f1; }
site() { curl --silent --insecure --max-time 20 --resolve server.test:443:127.0.0.1 "$@"; }
status() { site --output /dev/null --write-out '%{http_code}' "$@"; }
now() { readlink /opt/rzweb/current; }
says() {
  local wanted=$1 text=$2 got=0
  shift 2
  "$@" > /tmp/said 2>&1 || got=$?
  [ $got = "$wanted" ]
  grep -qF -- "$text" /tmp/said
}
fails() { if "$@" > /dev/null 2>&1; then return 1; fi; }
version() {
  mkdir "$1"
  tar -xzf "$archive" -C "$1" --strip-components=1
  (cd "$1" && eval "$2" && echo "$1" > VERSION)
  tar -czf "$1.tar.gz" -C "$1" --transform "s,^\.,$1," .
}

mkdir first
tar -xzf "$archive" -C first --strip-components=1 --no-same-owner
# only this test starts the mirror, or its timer would fetch the published engine after boot.
mkdir -p /run/systemd/system/rzweb-mirror.timer.d
printf '[Timer]\nOnCalendar=\nOnCalendar=2100-01-01\n' > /run/systemd/system/rzweb-mirror.timer.d/test.conf
# daily updates, turned on by install.sh, would restart the server during a test.
for timer in apt-daily apt-daily-upgrade; do
  mkdir -p /run/systemd/system/$timer.timer.d
  cp /run/systemd/system/rzweb-mirror.timer.d/test.conf /run/systemd/system/$timer.timer.d/
done
says 2 'give the host name' bash first/server/install.sh
python3 -m http.server 443 > /dev/null 2>&1 &
sleep 2
says 2 'port 443 is taken by "python3"' bash first/server/install.sh --name server.test --certificate self-signed --ssh-port 22
kill $!
wait
[ ! -e /etc/rzweb ]
says 0 'is set up' bash first/server/install.sh --name server.test --certificate self-signed --ssh-port 22
ok 'sets an empty machine up'

started() { systemctl show --property ActiveEnterTimestampMonotonic nginx rzweb rzweb-firewall; }
before=$(started)
touch before
says 0 'is set up' bash first/server/install.sh
[ "$(wc -l < /tmp/said)" = 1 ]
[ "$(started)" = "$before" ]
[ -z "$(find /etc /opt/rzweb /usr/local /var/lib/rzweb-acme -type f -newer before)" ]
ok 'a second run changes nothing'

says 0 'all is well.' rzweb state
fails grep 'without the ban' /tmp/said
ok 'the state is good'

if [ -e /opt/rzweb/current/mcp/dist/host/index.js ]; then
  cp -p /etc/rzweb/server.json settings
  sed -i 's/^{/{ "limits": { "disk_reserve_mb": 99999999 },/' /etc/rzweb/server.json
  systemctl restart rzweb
  sleep 3
  says 1 'takes no new files' rzweb state
  cp -p settings /etc/rzweb/server.json
  systemctl restart rzweb
  sleep 3
  says 0 'all is well.' rzweb state
  ok 'a full disk shows in the state'
fi

# a second computer beside this one.
ip netns add outside
ip link add inner type veth peer name outer netns outside
ip addr add 10.99.0.1/24 dev inner && ip link set inner up
ip -n outside addr add 10.99.0.2/24 dev outer && ip -n outside link set outer up
node=/opt/rzweb/node/bin/node
listener='require("node:http").createServer((_, res) => res.end("reached")).listen(9999)'
$node -e "$listener" & ip netns exec outside $node -e "$listener" &
sleep 2
from_outside() { ip netns exec outside curl --silent --insecure --max-time 4 "$@"; }
to_outside() { setpriv --reuid "$1" --clear-groups curl --silent --max-time 4 http://10.99.0.2:9999/; }
[ "$(curl --silent http://10.99.0.1:9999/)" = reached ]
fails from_outside http://10.99.0.1:9999/
[ "$(from_outside --output /dev/null --write-out '%{http_code}' --header 'host: server.test' http://10.99.0.1/)" = 301 ]
[ "$(from_outside --output /dev/null --write-out '%{http_code}' --resolve server.test:443:10.99.0.1 https://server.test/lab/x)" = 404 ]
ok 'only the open ports can be reached'
[ "$(to_outside root)" = reached ]
for user in rzweb rzweb-lab www-data; do fails to_outside $user; done
ok 'the services reach nobody'
kill %1 %2

[ "$(status --header 'cookie: rzweb_lab=old.run' https://server.test/)" = 503 ]
[ "$(head -c 6000000 /dev/zero | status --data-binary @- https://server.test/mcp)" = 413 ]
site --parallel --parallel-max 60 --output /dev/null --write-out '%{http_code}\n' 'https://server.test/health?[1-600]' | grep -qx 429
# hosts <format of an address>: the statuses that 900 of these addresses get at the same time.
hosts() {
  local i
  for ((i = 1; i <= 900; i++)); do
    # shellcheck disable=SC2059
    printf 'url = https://server.test/health\ninterface = "host!%s"\nresolve = "server.test:443:[::1]"\ninsecure\noutput = /dev/null\nwrite-out = "%%{http_code}\\n"\nnext\n' "$(printf "$1" "$i")"
  done | sed '$d' | curl --silent --parallel --parallel-max 60 --config - | sort | uniq -c | tr -s ' \n' ' '
}
ip -6 route add local 2001:db8::/32 dev lo
sysctl -q net.ipv6.ip_nonlocal_bind=1
# one /64 is one visitor, also when its zeros are abbreviated.
for network in 2001:db8:5:6 2001:db8:5:0 2001:db8:0:0; do
  hosts "$network:1:2:3:%x" > /tmp/said
  grep -q ' 429 ' /tmp/said
done
hosts '2001:db8:7:%x:1:2:3:4' > /tmp/said
grep -qx ' 900 200 ' /tmp/said
ok 'limits of the web server'

$node -e '
  const text = "POST /oauth/register HTTP/1.1\r\nHost: server.test\r\nContent-Type: application/json\r\nContent-Length: 60000\r\n\r\n{";
  for (let i = 1; i <= 700; i++) {
    const socket = require("node:tls").connect({ host: "::1", port: 443, servername: "server.test", rejectUnauthorized: false, localAddress: `2001:db8:8:${i % 8}::${i}` });
    socket.on("secureConnect", () => socket.write(text)).on("error", () => {}).resume();
  }
' &
sleep 5
for _ in 1 2 3 4 5; do [ "$(status https://server.test/health)" = 200 ]; done
kill $!
ok 'a network with slow requests keeps nobody out'

says 2 '1 to 72 hours' rzweb lab on 73
says 0 LAB_KEY= rzweb lab on 1
url=$(sed -n 's/^LAB_URL=//p' /tmp/said) key="authorization: Bearer $(sed -n 's/^LAB_KEY=//p' /tmp/said)"
[ "$(status "$url")" = 401 ]
echo 'hello from the lab' > index.html
[ "$(status --header "$key" --upload-file index.html "$url/files/site/index.html")" = 200 ]
[ "$(status --header "$key" --request PUT --data '' "$url/run/one")" = 200 ]
site --cookie-jar jar --output /dev/null "$url/run/one"
[ "$(site --cookie jar https://server.test/ | sed -n 1p)" = 'hello from the lab' ]
[ "$(status --header "$key" --upload-file index.html "$url/files/site/runtime/data/1a")" = 200 ]
site --cookie jar https://server.test/runtime/data/1a | grep -qx 'hello from the lab'
site --cookie jar 'https://server.test/log?signatures%20gone'
fails site --cookie jar --cookie-jar jar https://server.test/runtime/data/1a
[ "$(site --cookie jar https://server.test/ | sed -n 1p)" = 'hello from the lab' ]
says 0 'rzweb-lab     active' rzweb state
if grep -o 'without:.*' /tmp/said; then false; fi
says 0 'the lab is closed' rzweb lab off
[ "$(status "$url")" = 404 ]
[ -z "$(ls -A /var/lib/rzweb-lab)" ]
[ ! -e /run/rzweb-lab.env ]
ok 'the lab opens, serves a build and leaves nothing'

good='sed -i "s,https://[^\"]*,http://127.0.0.1:9998/engine," engine.json'
silent='echo "throw new Error(\"broken on purpose\");" > mcp/dist/host/index.js'
# fails only the start in the real place, not the trial.
late='sed -i "1a if (!process.argv[3].includes(\"trial\")) throw new Error(\"broken on purpose\");" mcp/dist/host/index.js'
version silent "$silent"
version late "$late"
version blind 'echo "throw new Error(\"no engine\");" > engine/rizin.js'
version refused 'echo "nonsense;" >> server/nginx.conf'
version good "$good"
version other "$good"
running=$(now) config=$(sum /etc/rzweb/nginx.conf)
says 1 'not the file with this digest' rzweb update good.tar.gz 00
says 1 'broken on purpose' rzweb update silent.tar.gz "$(sum silent.tar.gz)"
says 1 'no program can be opened with it' rzweb update blind.tar.gz "$(sum blind.tar.gz)"
[ "$(now)" = "$running" ]
says 1 'going back' rzweb update late.tar.gz "$(sum late.tar.gz)"
[ "$(now)" = "$running" ]
[ ! -e /opt/rzweb/late ]
says 1 'unknown directive "nonsense"' rzweb update refused.tar.gz "$(sum refused.tar.gz)"
[ "$(now)" = "$running" ]
[ "$(sum /etc/rzweb/nginx.conf)" = "$config" ]
ok 'an update that fails goes back'
says 0 'version good runs' rzweb update good.tar.gz "$(sum good.tar.gz)"
[ "$(now)" = /opt/rzweb/good ]
[ "$(readlink /opt/rzweb/previous)" = "$running" ]
[ -z "$(find /opt/rzweb -maxdepth 1 -name '.*')" ]
[ -z "$(find /opt/rzweb/good -type f -size +0 -exec filefrag -v {} + | sed -n /delalloc/p)" ]
says 0 'all is well.' rzweb state
ok 'an update takes the place, and is on the disk'

# the release's engine under another digest, and one that is no engine.
mkdir -p site/engine /run/systemd/system/rzweb-mirror.service.d /run/systemd/system/rzweb.service.d
cp -r first/engine next && echo >> next/manifest.json
mkdir dead && for file in rizin.js rizin.wasm LICENSES.txt; do echo > dead/$file; done
$node -p '
  const file = { bytes: 1, sha256: require("crypto").createHash("sha256").update("\n").digest("hex") };
  JSON.stringify({ version: "0", source: "0".repeat(40), variant: "stock", assets: { "rizin.js": file, "rizin.wasm": file } });
' > dead/manifest.json
cp -r dead wrong && echo >> wrong/manifest.json && printf x > wrong/rizin.js
release=$(sum first/engine/manifest.json) digest=$(sum next/manifest.json) dead=$(sum dead/manifest.json) wrong=$(sum wrong/manifest.json)
mv next "site/engine/${digest:0:16}" && mv dead "site/engine/${dead:0:16}" && mv wrong "site/engine/${wrong:0:16}"
[ ! -d "site/engine/${digest:0:16}/data" ] || mv "site/engine/${digest:0:16}/data" site/engine/data
pin() { echo "{\"manifest\":\"$1\"}" > site/engine.json; }
inside() { curl --silent --unix-socket /run/rzweb/http.sock "http://localhost$1"; }
engine() { inside /health | sed 's/.*"engine":"\([0-9a-f]*\)".*/\1/'; }
runs() {
  local got
  got=$(engine)
  [ "$got" = "$1" ] || echo "line ${BASH_LINENO[0]}: the server runs the engine ${got:-(no answer)} and not $1" >&2
  [ "$got" = "$1" ]
}
followed() {
  systemctl start rzweb-mirror
  sleep 1
  while [ "$(systemctl show --value --property ActiveState rzweb-engine)" = activating ]; do sleep 1; done
}
saved() { NODE_TLS_REJECT_UNAUTHORIZED=0 $node "$tests/saved.mjs" https://server.test "$@" 2> /tmp/said; }
echo '127.0.0.1 server.test' >> /etc/hosts
pin "$digest"
printf '[Service]\nEnvironment=MIRROR_PIN=http://127.0.0.1:9998/engine.json\n' > /run/systemd/system/rzweb-mirror.service.d/test.conf
systemctl daemon-reload
fails systemctl start rzweb-mirror
says 1 'the engine could not be copied' rzweb state
python3 -m http.server --bind 127.0.0.1 --directory site 9998 > /dev/null 2>&1 &
page=$!
sleep 2
runs "$release"
key=$(saved save)
# a program still uploading counts as work. one that uploads too slowly is refused.
$node -e '
  const sent = require("node:http").request({ socketPath: "/run/rzweb/http.sock", method: "POST", path: "/jobs?plan=" + encodeURIComponent("{\"depth\":1}"), headers: { host: "localhost", "content-length": 60000000 } });
  sent.on("error", () => {});
  setInterval(() => sent.write(Buffer.alloc(20000)), 1000);
' &
slow=$!
sleep 2
[[ $(inside /health) == *'"busy":true'* ]]
systemctl start rzweb-mirror
# packing takes minutes. the folder appears before the short trial.
for ((i = 0; i < 900; i++)); do [ ! -d "/opt/rzweb/good/engine-${digest:0:16}" ] || break; sleep 1; done
sleep 60
[ -d "/opt/rzweb/good/engine-${digest:0:16}" ]
[[ $(inside /health) == *'"busy":true'* ]]
runs "$release"
[ "$(systemctl show --value --property ActiveState rzweb-engine)" = activating ]
kill $slow
followed
runs "$digest"
ok 'the server takes the pinned engine, when no work is left'
says 0 'all is well.' rzweb state
grep -q "^engines .*${digest:0:16}" /tmp/said
[ "$(site "https://server.test/engine/${digest:0:16}/manifest.json" | sha256sum | cut -d' ' -f1)" = "$digest" ]
ok 'the pinned engine is there, in every encoding'
saved open "$key"
ok 'a saved project opens with the new engine'
[ "$(cd /opt/rzweb/good && ls -d engine engine-*)" = "$(printf 'engine\nengine-%s' "${digest:0:16}")" ]
[ -z "$(find /opt/rzweb/good ! -user root)" ]
[ -z "$(find /opt/rzweb/good ! -type l -perm /022)" ]
before=$(started)
followed
[ "$(started)" = "$before" ]
ok 'the same engine changes nothing, and older ones are gone'

says 0 'version other runs' rzweb update other.tar.gz "$(sum other.tar.gz)"
runs "$release"
printf '[Service]\nExecStartPre=/bin/sh -c "! readlink /opt/rzweb/current/engine | grep %s"\n' "${digest:0:16}" > /run/systemd/system/rzweb.service.d/test.conf
systemctl daemon-reload
followed
runs "$release"
[ ! -e "/opt/rzweb/other/engine-${digest:0:16}" ]
says 1 "the page's new one (${digest:0:16}) does not work here: the server did not start with it" rzweb state
before=$(started)
followed
[ "$(started)" = "$before" ]
rm -r /run/systemd/system/rzweb.service.d
systemctl daemon-reload
ok 'an engine that fails is taken back, and tried once'

says 0 'is set up' bash /opt/rzweb/previous/server/install.sh
[ "$(now)" = /opt/rzweb/good ]
runs "$digest"
ok 'the version before comes back with its engine'

pin "$dead"
before=$(started)
followed
runs "$digest"
[ "$(started)" = "$before" ]
says 1 'no program can be opened with it' rzweb state
pin "$wrong"
fails systemctl start rzweb-mirror
says 1 'The engine file rizin.js does not match its hash' rzweb state
pin ''
followed
runs "$digest"
[ "$(started)" = "$before" ]
says 0 'all is well.' rzweb state
ok 'an engine that does not start or arrives damaged changes nothing'
kill $page

sed -n '/^## Taking it away/,$p' first/docs/server.md | sed -n '/^```sh/,/^```$/p' | grep -v -e '^```' -e certbot\ delete > away.sh
rm -r /run/systemd/system/rzweb-mirror.service.d
bash -ex away.sh
[ -z "$(find /etc /opt /usr/local /var/lib -name '*rzweb*' -not -path '/var/lib/systemd/*')" ]
fails grep -q ^rzweb /etc/passwd /etc/group
fails nft list table inet rzweb
fails systemctl is-active nginx rzweb rzweb-mirror.timer
ok 'nothing of it is left'
echo 'everything works.'
