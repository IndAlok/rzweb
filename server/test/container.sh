#!/bin/bash
# runs machine.sh in an empty ubuntu 24.04 with its own network, so the host may use port 443.
# usage, with docker: server/test/container.sh <archive of server/pack.sh>
set -euo pipefail
archive=$(realpath "$1") root=$(realpath "$(dirname "$0")/../..")
docker build --tag rzweb-machine - <<'END'
FROM ubuntu:24.04
RUN rm /usr/sbin/policy-rc.d && apt-get -q update && \
  apt-get -q -y --no-install-recommends install dbus e2fsprogs iproute2 python3 systemd systemd-sysv
CMD ["/sbin/init"]
END
# /opt must be a real file system: the test checks that an update reached the disk.
machine=$(docker run --detach --privileged --cgroupns private --env container=docker --sysctl net.ipv6.conf.all.disable_ipv6=0 \
  --volume /opt --volume "$root:/rzweb:ro" rzweb-machine)
trap 'docker rm --force --volumes "$machine" > /dev/null' EXIT
docker cp "$archive" "$machine:/server.tar.gz"
# shellcheck disable=SC2016
timeout 60 bash -c 'until docker exec "$0" systemctl is-active --quiet multi-user.target 2> /dev/null; do sleep 1; done' "$machine" || {
  echo 'systemd did not start in the container.' >&2
  docker logs "$machine" >&2
  exit 1
}
docker exec "$machine" /rzweb/server/test/machine.sh /server.tar.gz
