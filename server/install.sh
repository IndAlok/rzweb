#!/bin/bash
# sets the online server up on an empty ubuntu 24.04, or brings an earlier one to this version.
# safe to run again, it changes only what differs. see docs/server.md.
#
#   install.sh --name <host name> [--certificate letsencrypt | self-signed | <address of an acme directory>]
#              [--accept-terms] [--ssh-port <port>]
#
# answers are kept in /etc/rzweb/install.conf, later runs need none.
# exits 0 when all works, 1 when something is still missing, 2 when it had to stop.
set -Eeuo pipefail
# lastpipe: put at the end of a pipe must set variables in this shell.
shopt -s lastpipe
umask 022
export LC_ALL=C DEBIAN_FRONTEND=noninteractive PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

here=$(realpath "$(dirname "$0")/..")
answers=/etc/rzweb/install.conf
packages=(nginx certbot nftables unattended-upgrades needrestart ca-certificates curl openssl xz-utils)
problems=()

say() { printf '%s\n' "$*"; }
fail() { printf 'install.sh: %s\n' "$*" >&2; exit 2; }
trap 'fail "stopped at line $LINENO: $BASH_COMMAND"' ERR

# writes stdin to a file and sets changed if it differed. calling it in a condition would hide errors.
put() {
  local mode=$1 owner=$2 target=$3 new
  mkdir -p "$(dirname "$target")"
  new=$(mktemp "$target.XXXXXX")
  cat > "$new"
  chmod "$mode" "$new"
  chown "$owner" "$new"
  if [ "$(stat -c '%a %U:%G' "$target" 2>/dev/null)" = "$(stat -c '%a %U:%G' "$new")" ] && cmp -s "$new" "$target"; then
    rm "$new"
  else
    mv -T "$new" "$target"
    say "wrote $target"
    changed=yes
  fi
}

# repoints a link atomically, and sets changed if it led elsewhere.
link() {
  [ "$(readlink "$2")" != "$1" ] || return 0
  ln -sfn "$1" "$2.new"
  mv -T "$2.new" "$2"
  changed=yes
}

read_answers() {
  NAME= CERTIFICATE=letsencrypt SSH_PORT= accepted=
  # shellcheck disable=SC1090
  [ ! -e $answers ] || . $answers
  while [ $# -gt 0 ]; do
    case $1 in
      --name) NAME=${2?} ;;
      --certificate) CERTIFICATE=${2?} ;;
      --ssh-port) SSH_PORT=${2?} ;;
      --accept-terms) accepted=yes; shift; continue ;;
      *) fail "unknown option $1. the first lines of this file list all of them." ;;
    esac
    shift 2
  done
  [[ $NAME =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$ ]] || fail "give the host name of the server: --name server.example.org"
  [[ $CERTIFICATE =~ ^(letsencrypt|self-signed|https://[^[:space:]\'\"]+)$ ]] || fail "--certificate is letsencrypt, self-signed or the https address of an acme directory."
  [[ $SSH_PORT =~ ^[0-9]*$ ]] || fail "--ssh-port needs a number."
}

check_machine() {
  [ "$(id -u)" = 0 ] || fail "run this as root."
  # shellcheck disable=SC1091
  [ "$(. /etc/os-release; echo "$ID $VERSION_ID")" = 'ubuntu 24.04' ] || fail "this is made for ubuntu 24.04."
  [ "$(uname -m)" = x86_64 ] || fail "this is made for x86-64."
  [ -d /run/systemd/system ] || fail "systemd does not run here."
  [ -s "$here/VERSION" ] || fail "run this from an unpacked release. server/pack.sh makes one."
  [ "$(df --output=avail -BM /opt | tail -1 | tr -dc 0-9)" -ge 1500 ] || fail "less than 1500 MB are free below /opt."
  local port user
  for port in 80 443; do
    user=$(ss -Hltnp "sport = :$port" | grep -v '"nginx"' | head -n 1) || true
    [ -z "$user" ] || fail "port $port is taken by $(grep -o '"[^"]*"' <<< "$user" | head -n 1 || echo 'another program'). stop that first, the web server needs the port."
  done
}

alone() {
  exec 8> /run/rzweb-install.lock
  flock --nonblock 8 || fail "this script runs already."
}

install_packages() {
  local missing=() name
  for name in "${packages[@]}"; do
    [ "$(dpkg-query -W -f='${db:Status-Abbrev}' "$name" 2>/dev/null)" = 'ii ' ] || missing+=("$name")
  done
  [ ${#missing[@]} -gt 0 ] || return 0
  say "installing ${missing[*]}"
  # the daily update check may hold the apt lists.
  apt-get -q update || { sleep 30; apt-get -q update; }
  NEEDRESTART_SUSPEND=1 apt-get -q -y -o DPkg::Lock::Timeout=600 -o Dpkg::Options::=--force-confold --no-install-recommends install "${missing[@]}"
}

# daily automatic security updates, restarting programs that use an updated library.
security_updates() {
  put 0644 root:root /etc/apt/apt.conf.d/60rzweb <<'END'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
Unattended-Upgrade::Remove-Unused-Dependencies "true";
END
  put 0644 root:root /etc/needrestart/conf.d/rzweb.conf <<'END'
$nrconf{restart} = 'a';
END
  systemctl enable --quiet --now apt-daily.timer apt-daily-upgrade.timer unattended-upgrades.service
}

add_users() {
  local name
  for name in rzweb rzweb-lab rzweb-mirror; do
    id "$name" > /dev/null 2>&1 || { useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$name"; say "added the user $name"; }
  done
  # nginx has to reach the sockets.
  id -nG www-data | grep -qw rzweb || usermod --append --groups rzweb www-data
  install -d -m 0755 -o root -g root /opt/rzweb /var/lib/rzweb-acme
  install -d -m 0750 -o root -g rzweb /etc/rzweb
  install -d -m 0755 -o rzweb-mirror -g rzweb-mirror /var/lib/rzweb-mirror
}

keep_answers() {
  put 0644 root:root $answers <<END
NAME='$NAME'
CERTIFICATE='$CERTIFICATE'
SSH_PORT='$SSH_PORT'
END
}

install_node() {
  local digest url folder work
  rm -rf /opt/rzweb/.node.*
  read -r digest url < "$here/server/node.pin"
  folder=/opt/rzweb/$(basename "$url" .tar.xz)
  if [ ! -x "$folder/bin/node" ]; then
    say "installing $(basename "$folder")"
    work=$(mktemp -d /opt/rzweb/.node.XXXXXX)
    curl --fail --silent --show-error --max-time 900 --retry 3 -o "$work/archive" "$url" || { rm -rf "$work"; fail "node could not be loaded from $url."; }
    echo "$digest  $work/archive" | sha256sum --check --quiet > /dev/null || { rm -rf "$work"; fail "$url is not the file that server/node.pin names. nothing was installed."; }
    mkdir "$work/node"
    tar -xf "$work/archive" -C "$work/node" --strip-components=1 --no-same-owner --wildcards '*/bin/node' '*/LICENSE'
    # names can reach the disk before contents, leaving empty files after a power cut.
    sync -f "$work/node"
    mv -T "$work/node" "$folder"
    rm -rf "$work"
  fi
  changed=
  link "$folder" /opt/rzweb/node
  restart=$restart$changed
}

install_release() {
  local version folder before
  version=$(cat "$here/VERSION")
  [[ $version =~ ^[0-9A-Za-z.-]+$ ]] || fail "the VERSION of this release is damaged."
  folder=/opt/rzweb/$version
  if [ ! -d "$folder" ]; then
    rm -rf "$folder.new"
    cp -r "$here" "$folder.new"
    mv "$folder.new/engine" "$folder.new/engine-release"
    ln -s engine-release "$folder.new/engine"
    chown -R root:root "$folder.new"
    chmod -R u=rwX,go=rX "$folder.new"
    sync -f "$folder.new"
    mv -T "$folder.new" "$folder"
  fi
  before=$(readlink /opt/rzweb/current || true)
  if [ "$before" != "$folder" ]; then
    [ -z "$before" ] || link "$before" /opt/rzweb/previous
    link "$folder" /opt/rzweb/current
    restart=yes
    say "version $version"
  fi
}

write_config() {
  changed=
  # these three keys belong to this script, the rest of the file is the owner's.
  /opt/rzweb/node/bin/node -e '
    const { existsSync, readFileSync } = require("node:fs");
    const [file, address] = process.argv.slice(1);
    const kept = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
    console.log(JSON.stringify({ ...kept, address, listen: "/run/rzweb/http.sock", store: "/var/lib/rzweb" }, null, 2));
  ' /etc/rzweb/server.json "https://$NAME" | put 0640 root:rzweb /etc/rzweb/server.json
  [ -z "$changed" ] || restart=yes
  changed=
  put 0644 root:root /etc/systemd/journald.conf.d/rzweb.conf <<'END'
[Journal]
SystemMaxUse=200M
MaxRetentionSec=14day
END
  [ -z "$changed" ] || systemctl restart systemd-journald
  put 0755 root:root /usr/local/sbin/rzweb <<'END'
#!/bin/bash
name=${1:-state}
case $name in
  state|lab|update) shift; exec bash "/opt/rzweb/current/server/$name.sh" "$@" ;;
esac
echo 'rzweb state | rzweb lab on [hours] | rzweb lab off | rzweb update <archive> <sha-256>' >&2
exit 2
END
}

install_units() {
  local unit without=
  # a container without nesting refuses NoExecPaths, and then no service using it would start.
  systemd-run --quiet --wait --collect -p NoExecPaths=/var/tmp /bin/true > /dev/null 2>&1 || without='/^NoExecPaths=/d'
  changed=
  while read -r unit; do
    sed "$without" "$here/server/units/$unit" | put 0644 root:root "/etc/systemd/system/$unit"
  done < <(cd "$here/server/units" && find . -type f -printf '%P\n' | sort)
  [ -z "$changed" ] || { systemctl daemon-reload; restart=yes; }
}

# every source of the ssh port. one too many beats locking everyone out.
ssh_ports() {
  local connection=${SSH_CONNECTION:-}
  {
    echo "$SSH_PORT"
    echo "${connection##* }"
    sshd -T 2>/dev/null | sed -n 's/^port //p'
    systemctl show --property Listen ssh.socket 2>/dev/null | grep -oE ':[0-9]+ ' | tr -d ': '
    ss -Hltnp 2>/dev/null | awk '/"sshd"/ { sub(/.*:/, "", $4); print $4 }'
  } | grep -xE '[0-9]+' | sort -un || true
}

firewall() {
  local ports
  ports=$(ssh_ports | paste -sd,)
  if [ -z "$ports" ]; then
    problems+=("the firewall is off, because no port of ssh was found. run this again with --ssh-port <port>.")
    return
  fi
  changed=
  sed "s/@SSH@/${ports//,/, }/" "$here/server/firewall.nft" | put 0644 root:root /etc/rzweb/firewall.nft
  [ -z "$changed" ] || systemctl reload-or-restart rzweb-firewall || true
  systemctl enable --quiet --now rzweb-firewall || problems+=("the firewall is off: $(journalctl -u rzweb-firewall -n 3 -o cat | tr '\n' ' ')")
}

public=/etc/letsencrypt/live
own=/etc/rzweb/tls

web_server() {
  local folder=$own new log
  changed=
  if [ "$CERTIFICATE" != self-signed ] && [ -s "$public/$NAME/fullchain.pem" ]; then
    folder=$public/$NAME
  elif ! openssl x509 -noout -checkend 864000 -in $own/fullchain.pem > /dev/null 2>&1 ||
    ! openssl x509 -noout -checkhost "$NAME" -in $own/fullchain.pem | grep -q 'does match'; then
    install -d -m 0700 $own
    openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 3650 -subj '/CN=rzweb' \
      -addext "subjectAltName=DNS:$NAME" -keyout $own/privkey.pem -out $own/fullchain.pem 2>/dev/null
    changed=yes
  fi
  new=$(mktemp)
  sed -e "s|@NAME@|$NAME|" -e "s|@CERTIFICATE@|$folder/fullchain.pem|" -e "s|@KEY@|$folder/privkey.pem|" \
    -e "$([ -e /proc/net/if_inet6 ] || echo '/listen \[::\]/d')" "$here/server/nginx.conf" > "$new"
  # otherwise bad settings show only at the next nginx start.
  log=$(nginx -t -q -c "$new" 2>&1) || fail "nginx does not take its settings: $log"
  put 0644 root:root /etc/rzweb/nginx.conf < "$new"
  rm "$new"
  if [ -n "$changed" ]; then
    # on the first run nginx still has its package settings.
    if grep -qs /etc/rzweb/nginx.conf "/proc/$(cat /run/nginx.pid 2>/dev/null)/cmdline"; then systemctl reload nginx; else systemctl restart nginx; fi
  fi
  systemctl enable --quiet --now nginx
}

certificate() {
  local directory=$CERTIFICATE log renewal=/etc/letsencrypt/renewal/$NAME.conf
  [ "$CERTIFICATE" != self-signed ] || return 0
  [ "$CERTIFICATE" != letsencrypt ] || directory=https://acme-v02.api.letsencrypt.org/directory
  put 0755 root:root /etc/letsencrypt/renewal-hooks/deploy/rzweb <<'END'
#!/bin/sh
systemctl reload nginx
END
  ! grep -qsFx "server = $directory" "$renewal" || return 0
  if [ -z "$accepted" ]; then
    problems+=("the certificate is missing. $directory gives one to people who accept its terms: read them (let's encrypt: https://letsencrypt.org/repository/) and run this again with --accept-terms.")
    return
  fi
  log=$(certbot certonly --non-interactive --agree-tos --register-unsafely-without-email --force-renewal --server "$directory" \
    --webroot --webroot-path /var/lib/rzweb-acme --domain "$NAME" --cert-name "$NAME" 2>&1) || {
    problems+=("the certificate is missing. certbot says: $(tail -n 12 <<< "$log")")
    return
  }
  web_server
}

start() {
  systemctl enable --quiet certbot.timer rzweb.service rzweb-mirror.timer
  if [ -n "$restart" ]; then systemctl restart rzweb.service || true; fi
  systemctl start certbot.timer rzweb.service rzweb-mirror.timer || true
}

restart=
read_answers "$@"
check_machine
alone
install_packages
add_users
keep_answers
security_updates
install_node
install_release
write_config
install_units
firewall
web_server
certificate
start
found=$(/opt/rzweb/node/bin/node "$here/server/check.mjs" "$NAME" "$CERTIFICATE" 30) || problems+=("$found")
if [ ${#problems[@]} -gt 0 ]; then
  printf 'not done yet:\n' >&2
  printf -- '- %s\n' "${problems[@]}" >&2
  exit 1
fi
say "https://$NAME is set up. rzweb state shows how it is doing."
