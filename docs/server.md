# the online server

the page works without it. everything here is an addition that one can run on a machine of one's own.

## trying it on your own computer

with an engine from `npm run engine` and the packages of `mcp/` installed:

```sh
npm --prefix mcp run build
node mcp/dist/host/index.js
```

it listens on `http://localhost:8790` for programs of this computer only and keeps its files in `~/.rzweb/server`. `--config <file>` gives it settings.

## settings

one json file, on the machine `/etc/rzweb/server.json`. no key is needed, and one that the server does not know stops it with a reason. `systemctl restart rzweb` reads the file again.

| key | default | is |
| --- | --- | --- |
| `listen` | 8790 | a port of this computer, or the path of a socket |
| `address` | the port on localhost | the address that people use |
| `store` | `~/.rzweb/server` | the folder of the accounts |
| `visitor_header` | `x-real-ip` behind a socket, else none | where the web server in front writes the address of a visitor |
| `origins` | `["https://rizin.pages.dev"]` | web pages that may send files and call tools |
| `engine` | the one of `npm run engine` | `{"folder": "...", "manifest": "<sha-256 of its manifest.json>"}`. the digest can be left out |
| `operator` | none | `{"name": "...", "contact": "..."}` for the privacy page: who runs this server, and where abuse is reported. **enter it before others use the server** |
| `machine` | none | `{"name": "...", "backup_days": 7}` for the same page: whose machine it is, and how long copies of its disk are kept |
| `client_documents` | `false` | `true` lets an app sign in with the address of its own description |
| `limits` | | the numbers below, and those of the [page](#what-the-page-asks-it-for) |

`install.sh` writes `address`, `listen` and `store` and leaves everything else in the file alone.

| key in `limits` | default | is |
| --- | --- | --- |
| `account_mb`, `file_mb` | 256, 100 | everything in one account, and one file |
| `idle_days` | 14 | days without use before an account is deleted |
| `empty_idle_days` | 30 | the same for an account that never stored a file. whichever number is smaller counts for it |
| `disk_reserve_mb` | 2048 | what stays free on the disk. below that nobody can store anything new |
| `new_accounts_per_day` | 5 | of one network, and here a whole /48 of ipv6 is one |
| `engines`, `engines_mb`, `engine_mb` | 10, 3000, 900 | accounts that work at the same time, the memory of all engines, and of one |
| `engine_idle_s`, `engine_hold_s`, `engine_turn_s` | 300, 2, 60 | seconds that an engine stays after its last call, that it is safe from others after a call, and that it may work while others wait |
| `call_cpu_s`, `call_wait_s` | 300, 900 | processor time of one call, and how long a call may take in all |
| `calls_per_account`, `line_s` | 8, 45 | calls of one account at a time, and seconds that a call waits for a free engine |
| `connections` | 512 | requests that are open at the same time. when more come, the network with the most slow uploads and downloads loses its oldest one |

a network is one ipv4 address or one /64 of ipv6. all networks of one /48 together get four times as much, but no more new accounts than one.

anybody can make an account, so somebody who wants to can fill the disk with time: from one address 5 accounts of 256 mb, 1.3 gb a day. nothing of others is lost then, but new files are refused until accounts end. `rzweb state` says so. smaller numbers for `new_accounts_per_day` and `account_mb` make it slower.

## the machine

ubuntu 24.04 on x86-64, empty. 2 cores, 4 gib of memory and 10 gb of disk are enough, and a container (lxc) will do. the host name has to lead to it on port 80 and 443.

| what | runs as | does |
| --- | --- | --- |
| nginx | `www-data` | the only program that listens on the network. ends tls and passes requests on through unix sockets |
| `rzweb.service` | `rzweb` | the tools, with one process for each account that works right now (`mcp/src/host/`) |
| `rzweb-lab.service` | `rzweb-lab` | a place for tests on real devices. runs only after `rzweb lab on` |
| `rzweb-mirror.timer` | `rzweb-mirror` | looks for a new engine every hour |
| `rzweb-firewall.service` | root | lets in ssh, 80 and 443. the first two users above and nginx can not open a connection to anywhere |
| `certbot.timer` | root | renews the certificate |
| `apt-daily-upgrade.timer` | root | installs the security updates of ubuntu every day and starts the programs again that use them |

- **no docker**: it takes 100 to 200 mb of the little memory, needs a container inside a container here, and brings nothing that systemd has not got already: limits, a private file system, no network, no rights. one program less has to be kept up to date.
- **nginx and certbot from ubuntu**: they are what the network can reach, so their updates have to come by themselves. node would not get any. it is pinned by its digest in `server/node.pin`, sits behind nginx and changes with a new version of the server.
- nothing on the machine can get into github or cloudflare, and nobody else can start an update.

| where | what |
| --- | --- |
| `/opt/rzweb/<version>` | the program with its engine. `current` and `previous` lead to two of them |
| `/etc/rzweb` | `server.json` ([settings](#settings) of the server), `install.conf` (answers for the script), and files that the script writes again each time |
| `/var/lib/rzweb` | the encrypted folders of the accounts |
| `/var/lib/rzweb-mirror`, `/var/lib/rzweb-lab`, `/var/lib/rzweb-acme` | engine files, the build under test, the questions of the certificate authority |

nginx writes no log, because each line would name a visitor. everything else is in the journal (`journalctl -u rzweb`), which keeps 14 days and at most 200 mb.

## what the page asks it for

`online.json` at the root of the repository has the address. nothing of this shows in a build without one. each request needs a click of the person, and only the pages in `origins` can make it.

- **files of an account** (`/files`, `/account`): sent by the page for an app that works with the same key.
- **analysis** (`/jobs`): `POST /jobs?plan={"depth":2}` takes a project file with its program and answers with an id and a place in the line. `GET /jobs/<id>` tells how it goes, `GET /jobs/<id>/result` is a project of rizin, `DELETE /jobs/<id>` ends it. the program is deleted when the analysis ends, the result after the page has it or has not asked for ten minutes. a restart ends all of them. the page sends nothing when `runtime` in `/health` names another engine than its own, so **bring a new version of the server together with a new `engine.json`**.
- **shared projects** (`/links`): `POST /links?days=7` (1, 7 or 30) takes what the browser encrypted, `GET /links/<id>` gives it back, `DELETE /links/<id>` needs the word that the first answer had. the key stands behind the `#` of the link and never gets here.

| key in `limits` | default | is |
| --- | --- | --- |
| `jobs`, `jobs_waiting` | 2, 20 | analyses at a time, and in the line behind them |
| `jobs_per_visitor`, `jobs_per_day` | 2, 50 | of one network at a time, and in a day |
| `job_kept_s` | 600 | seconds that a program or result waits for its page |
| `link_mb`, `links_mb` | 20, 4000 | the size of one shared project, and of all |
| `links_per_day` | 20 | new links of one network in a day. together they have at most a fortieth of `links_mb` |

one analysis gets the memory and the processor time of one call (`engine_mb`, `call_cpu_s`). if the time ends after a stage, the page gets the finished ones.

to delete a shared project that somebody reported, take the part between `#share=` and the dot out of its link:

```sh
rm /var/lib/rzweb/links/$(printf %s <that part> | sha256sum | cut -d' ' -f1)
```

## installing

1. on your own computer, with the packages of `mcp/` installed. the second argument is an engine package, for example the one that `npm run engine` puts below `~/.rzweb/engine`:

   ```sh
   server/pack.sh ~/.rzweb/engine/<id> .
   scp -P <port> rzweb-server-<version>.tar.gz root@<server>:
   ```

   the last line that `pack.sh` prints is the sha-256 of the archive.

2. on the server, as root. the certificate comes from let's encrypt, `--accept-terms` says that you have read [their terms](https://letsencrypt.org/repository/):

   ```sh
   sha256sum rzweb-server-<version>.tar.gz    # has to be the same digest
   mkdir release && tar -xzf rzweb-server-<version>.tar.gz -C release --strip-components=1 --no-same-owner
   bash release/server/install.sh --name <host name> --accept-terms
   ```

   it takes about five minutes the first time. it ends with `is set up`, or with a list of what is missing and how to mend it. running it again is always safe: it changes only what differs, and later runs need no options.

`--certificate self-signed` skips let's encrypt, and `--certificate https://…/directory` asks another authority. ssh stays open on every port that it uses at that moment, `--ssh-port` adds one.

**if you are locked out**: open the console of the provider and run `systemctl stop rzweb-firewall`.

### what to check afterwards

`rzweb state` asks the machine from the inside. it ends with `all is well.` or with what is wrong and where to look. these need a second look:

1. **a second ssh connection**, before you close the first one. the firewall is on now.
2. **the rows `rzweb` and `rzweb-lab`** (the second one while the lab is open). a container can refuse parts of the protection. then the row says `without ...`. see [below](#when-a-container-refuses-something).
3. **from another computer**:

   ```sh
   curl -i https://<host name>/health         # 200, or 503 as long as the release has no online server
   curl -i http://<host name>/                # 301 to https
   curl -ik https://<address of the machine>/ # no answer: only the name is served
   nc -zw 5 <address of the machine> 25       # no answer, whatever runs there
   ```
4. **a restart**: `reboot`, wait a minute, `rzweb state`.
5. **the next morning**: the row `updates` has a date, `systemctl list-timers` shows when `certbot` looks next.

### when a container refuses something

each service has a user without any rights, sees a system that it can only read, has no network and may use few system calls. tried in an unprivileged container the way proxmox makes one:

- **with nesting** (a switch of the container that only the host can change) it takes everything.
- **without nesting** it refuses one thing, the ban on running files in the folders of the accounts. `install.sh` notices that and leaves it out, and `rzweb state` says `without the ban on running its files`. nothing here ever runs such a file, the ban is a second lock. when nesting is on, run `/opt/rzweb/current/server/install.sh` once more and it is back.

if the row says `without: ...` with a list, the container is stricter than that. the firewall still refuses every connection of these users.

## updating

pack a release as above, copy it, and then

```sh
rzweb update rzweb-server-<version>.tar.gz <sha-256>
```

it compares the digest, starts the new program next to the old one with an empty folder and a socket of its own, and waits for its `/health`. only then the new version takes the place, and everything is checked from the outside again. if something fails that worked before, the old version comes back by itself and the command ends with status 1. open calls get 20 seconds to finish, clients go on without a new sign-in.

the version before stays in `/opt/rzweb/previous`. to go back to it by hand: `bash /opt/rzweb/previous/server/install.sh`. it may not be able to open a project that the newer version saved. the project stays as it is, and the newer version opens it again.

a new node comes with a new line in `server/node.pin`. take the digest from `SHASUMS256.txt` of that version on nodejs.org.

## how it is doing

```sh
rzweb state                       # versions, services, memory, queue, disk, certificate, updates, errors
curl https://<host name>/health   # the short answer for a monitor: 200 or 503
```

`rzweb state` ends with status 1 when something is wrong. nothing on the machine sends a message to anybody, so let a monitor of your choice look at `/health`.

| sign | what to do |
| --- | --- |
| `the certificate ends in ... days` | `certbot renew` says why. port 80 has to reach the machine, the authority asks there |
| `the disk is ... % full` | the row `disk` says who has it. the server refuses new files before that and never deletes one early |
| `the server takes no new files` | the row `disk` says who has the room. the server never deletes an account early, smaller limits help from then on |
| `engines were ended since the start` | single files needed more memory than one account gets. only a problem when it grows every day |
| `the engine could not be copied` | the next try comes within the hour. the page does not need the copy |

## the second place for the engine

the page loads its engine from github: 48 mb, 9 mb on the way with gzip. this machine keeps a copy below `/engine/<id>/`, packed once as small as it gets: 6 mb with brotli or zstd, and gzip for old browsers. page and `npm run engine` ask this copy only when github fails or brings less than 2 mb in ten seconds, and check the same digests. `online.json` has the address.

`rzweb-mirror` reads the pinned digest from `engine.json` on the main branch every hour, loads that engine from the address in the `engine.json` of its own release, compares every digest and keeps the last five. packing takes five minutes and up to 500 mb of memory.

## the lab

for tests on real phones and old browsers: a build of the page with its suites behind an address that nobody can guess, with https and the headers that the page needs.

```sh
rzweb lab on 8     # hours, at most 72. prints LAB_URL and LAB_KEY
rzweb lab          # open or closed
rzweb lab off      # deletes the build and the secrets
```

it closes by itself after that time and after a restart. whoever has `LAB_KEY` can put pages on this host name, so treat it like a password. devices only get the address.

| request below `LAB_URL` | does |
| --- | --- |
| `GET /` with the key | what is there: digests of the files, results of the runs, the end |
| `PUT /files/site/<path>`, `DELETE ...` with the key | one file of the build (`dist/`). the body is the file, `content-encoding: gzip` is understood |
| `PUT /files/test/<path>`, `DELETE ...` with the key | suites and samples, served from the root of the address |
| `PUT /run/<name>` with the key | the module that a run loads into the page. answers with the address to `open`. `/run/<name>?plain` serves this run without the isolation headers |
| `GET /run/<name>` | what a device opens. it forgets what the page stored there before and leads to `/` |
| `GET /report/<name>?after=<line>&wait=<seconds>` with the key | new lines of the run and its result, `PASS ...` or `FAIL ...` |

[scripts/test-devices.py](../scripts/test-devices.py) does all of this for a build and a list of devices, see [contributing](../CONTRIBUTING.md#real-phones-and-old-browsers).

the key goes into `authorization: Bearer <key>`. a suite reports with `fetch('/log?' + encodeURIComponent(text))`, like in `scripts/page-kit.mjs`. the same program runs on your own computer with `node server/lab.mjs`.

chrome 87 and older on macos trust the certificates of the system, where the one of let's encrypt can be missing. let the test tool accept it (`acceptInsecureCerts`).

## taking it away

```sh
systemctl disable --now rzweb rzweb-lab rzweb-mirror.timer rzweb-firewall nginx certbot.timer
certbot delete --cert-name <host name>
rm -rf /opt/rzweb /etc/rzweb /var/lib/rzweb* /usr/local/sbin/rzweb /etc/systemd/system/rzweb* /etc/systemd/system/nginx.service.d/rzweb.conf
rm -f /etc/letsencrypt/renewal-hooks/deploy/rzweb /etc/apt/apt.conf.d/60rzweb /etc/needrestart/conf.d/rzweb.conf /etc/systemd/journald.conf.d/rzweb.conf
systemctl daemon-reload
for name in rzweb rzweb-lab rzweb-mirror; do userdel $name; done
groupdel rzweb                    # nginx belonged to it, so it is still there
```

the packages of ubuntu stay, among them nginx and certbot. their services are off after this.
