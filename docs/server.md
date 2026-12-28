# Online server

You can run a server of your own next to the page. RzWeb works without one. With one you get:

| Feature | What happens |
| --- | --- |
| **MCP over the web** | AI apps that take only a URL can use the [tools](../mcp/README.md#tools) on projects you send there. Each account is a key, and nobody can replace a lost one |
| **Analyze on the online server** | A phone or slow computer hands over the analysis. The server deletes the program when the analysis ends |
| **Share a link** | A link to your names, comments, types and notes, without the program. The browser encrypts it, and the key is only in the link. It ends after 1, 7 or 30 days |
| **A second engine host** | The page and `npm run engine` get the engine here when the first host fails or is slow |

The page shows these entries when `online.json` holds the address of a server at build time. Nothing goes there without a click.

## Try it on your computer

```sh
npm --prefix mcp ci
npm --prefix mcp run engine
node mcp/dist/host/index.js
```

It listens on `http://localhost:8790` for programs of this computer and keeps its files in `~/.rzweb/server`.

## Install

You need an empty Ubuntu 24.04 on x86-64 with 2 cores, 4 GiB of memory and 10 GB of disk. A container (LXC) will do. The host name has to lead to it on ports 80 and 443.

1. On your own computer, pack a release. `../rzwasi/dist` is an [engine you built](development.md#build-everything):

   ```sh
   server/pack.sh ../rzwasi/dist .
   scp -P <port> rzweb-server-<version>.tar.gz root@<server>:
   ```

   The last line it prints is the SHA-256 of the archive.

2. On the server, as root. `--accept-terms` accepts the [terms of Let's Encrypt](https://letsencrypt.org/repository/):

   ```sh
   sha256sum rzweb-server-<version>.tar.gz
   mkdir release && tar -xzf rzweb-server-<version>.tar.gz -C release --strip-components=1 --no-same-owner
   bash release/server/install.sh --name <host name> --accept-terms
   ```

   It takes about five minutes and ends with `is set up`, or with what is missing. You can run it again at any time.

3. Enter `operator` in the settings below. Open a second SSH connection before you close the first one, because the firewall is on now. If you are locked out, run `systemctl stop rzweb-firewall` in the console of your provider.

The installer sets up nginx, a certificate that renews itself, a firewall that lets in SSH, 80 and 443, and daily security updates. The server runs as a user without rights. It and nginx cannot open connections of their own, and nginx writes no log. If a container refuses the ban on running files in the account folders, `rzweb state` says so. Turn on nesting for the container and run `/opt/rzweb/current/server/install.sh` again.

## Settings

The file is `/etc/rzweb/server.json`. No key is required. An unknown one stops the server with a reason. Run `systemctl restart rzweb` after a change.

| key | default | what it is |
| --- | --- | --- |
| `listen` | 8790 | A port of this computer, or the path of a socket |
| `address` | the port on localhost | The address people use |
| `store` | `~/.rzweb/server` | The folder of the accounts |
| `visitor_header` | `x-real-ip` behind a socket, else none | Where the web server in front writes the address of a visitor |
| `origins` | `["https://rizin.pages.dev"]` | Web pages that may send files and call tools |
| `engine` | the one of `npm run engine` | `{"folder": "...", "manifest": "<sha-256 of its manifest.json>"}` |
| `operator` | none | `{"name": "...", "contact": "..."}` for the privacy page. **Enter it before others use the server** |
| `machine` | none | `{"name": "...", "backup_days": 7}` for the same page: whose machine it is, and how long disk copies are kept |
| `client_documents` | `false` | `true` lets an app sign in with the address of its own description |
| `limits` | | The numbers below |

A network in this table is one IPv4 address or one /64 of IPv6.

| key in `limits` | default | what it is |
| --- | --- | --- |
| `account_mb`, `file_mb` | 256, 100 | Everything in one account, and one file |
| `idle_days` | 14 | Days without use before an account is deleted |
| `empty_idle_days` | 30 | The same for an account that never stored a file. The smaller number counts |
| `disk_reserve_mb` | 2048 | Disk space that stays free. Below it the server takes no new files |
| `new_accounts_per_day` | 5 | New accounts of one network, or one /48 of IPv6 |
| `engines`, `engines_mb`, `engine_mb` | 10, 3000, 900 | Accounts at work at the same time, the memory of all engines, and of one |
| `engine_idle_s`, `engine_hold_s`, `engine_turn_s` | 300, 2, 60 | Seconds an engine stays after its last call, is safe from others after a call, and may work while others wait |
| `call_cpu_s`, `call_wait_s` | 300, 900 | Processor time of one call, and its time in all |
| `calls_per_account`, `line_s` | 8, 45 | Calls of one account at a time, and seconds a call waits for a free engine |
| `connections` | 512 | Open requests at the same time |
| `jobs`, `jobs_waiting` | 2, 20 | Analyses for the page at a time, and in the line behind them |
| `jobs_per_visitor`, `jobs_per_day` | 2, 50 | Analyses of one network at a time, and in a day |
| `job_kept_s` | 600 | Seconds a program or result waits for its page |
| `link_mb`, `links_mb` | 20, 4000 | The size of one shared project, and of all |
| `links_per_day` | 20 | New links of one network in a day |

Anybody can make an account, so somebody could fill the disk over time. Smaller numbers for `new_accounts_per_day` and `account_mb` slow that down.

To delete a shared project that somebody reported, take the part between `#share=` and the dot out of its link:

```sh
rm /var/lib/rzweb/links/$(printf %s <that part> | sha256sum | cut -d' ' -f1)
```

## Update and watch

```sh
rzweb update rzweb-server-<version>.tar.gz <sha-256>   # goes back by itself if something fails
bash /opt/rzweb/previous/server/install.sh             # goes back by hand
rzweb state                                            # ends with "all is well." or says what is wrong
curl https://<host name>/health                        # 200 or 503, for a monitor
```

The server sends no messages, so let a monitor look at `/health`. When `engine.json` on the main branch names a new engine, the server tries it and changes to it within about two hours. An engine that fails is taken back.

## The lab

The lab puts a build of the page and its tests behind an address nobody can guess, for real phones and old browsers. [test-devices.py](../scripts/test-devices.py) does the rest.

```sh
rzweb lab on 8     # hours, at most 72. prints LAB_URL and LAB_KEY
rzweb lab off      # deletes the build and the secrets
```

Whoever has `LAB_KEY` can put pages on your host name, so treat it like a password.

## Taking it away

```sh
systemctl disable --now rzweb rzweb-lab rzweb-mirror.timer rzweb-firewall nginx certbot.timer
certbot delete --cert-name <host name>
rm -rf /opt/rzweb /etc/rzweb /var/lib/rzweb* /usr/local/sbin/rzweb /etc/systemd/system/rzweb* /etc/systemd/system/nginx.service.d/rzweb.conf
rm -f /etc/letsencrypt/renewal-hooks/deploy/rzweb /etc/apt/apt.conf.d/60rzweb /etc/needrestart/conf.d/rzweb.conf /etc/systemd/journald.conf.d/rzweb.conf
systemctl daemon-reload
for name in rzweb rzweb-lab rzweb-mirror; do userdel $name; done
groupdel rzweb                    # nginx belonged to it, so it is still there
```

The Ubuntu packages stay, among them nginx and certbot, with their services off.
