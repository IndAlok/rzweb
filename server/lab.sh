#!/bin/bash
# rzweb lab on [hours] | rzweb lab off | rzweb lab : a place for tests on real devices. closed unless it is opened here.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo 'run this as root.' >&2; exit 1; }
secrets=/run/rzweb-lab.env

state() {
  if systemctl is-active --quiet rzweb-lab; then
    echo "the lab is open until $(date -u -d "@$(sed -n 's/^LAB_UNTIL=//p' $secrets)" '+%F %H:%M') utc"
  else
    echo 'the lab is closed'
  fi
}

case ${1:-} in
  on)
    hours=${2:-8}
    [[ $hours =~ ^[0-9]+$ ]] && [ "$hours" -ge 1 ] && [ "$hours" -le 72 ] || { echo 'the lab can be open for 1 to 72 hours.' >&2; exit 2; }
    # shellcheck disable=SC1091
    . /etc/rzweb/install.conf
    systemctl stop rzweb-lab
    secret=$(openssl rand -hex 16) key=$(openssl rand -hex 32)
    (umask 077; cat > $secrets <<END
LAB_SECRET=$secret
LAB_KEY=$key
LAB_UNTIL=$(($(date +%s) + hours * 3600))
LAB_ADDRESS=https://$NAME
END
    )
    systemctl start rzweb-lab
    # it asks for the key as soon as it is there.
    for ((tries = 0; ; tries++)); do
      [ "$(curl --silent --insecure --output /dev/null --write-out '%{http_code}' --resolve "$NAME:443:127.0.0.1" "https://$NAME/lab/$secret")" != 401 ] || break
      [ $tries -lt 60 ] || { echo 'the lab does not answer. journalctl -u rzweb-lab -n 20 says why.' >&2; exit 1; }
      sleep 0.5
    done
    state
    # what the runner needs. whoever has the key can put pages on this address.
    printf 'LAB_URL=https://%s/lab/%s\nLAB_KEY=%s\n' "$NAME" "$secret" "$key"
    ;;
  off)
    systemctl stop rzweb-lab
    state
    ;;
  '') state ;;
  *) echo 'rzweb lab on [hours] | rzweb lab off | rzweb lab' >&2; exit 2 ;;
esac
