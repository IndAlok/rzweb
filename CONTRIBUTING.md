# Contributing

Telegram chat is [here](https://telegram.dog/rizinweb). Bugs and ideas go on [GitHub issues](https://github.com/IndAlok/rzweb/issues/new/choose). The wasm build lives in [rzwasi](https://github.com/IndAlok/rzwasi).

## Layout

This repo is the React frontend. Rizin is compiled to WebAssembly in rzwasi and loaded at runtime. There is no native code here.

```
src/
  components/   disassembly, graph, hex views
  lib/rizin/    worker, RPC, session, project bundles
  stores/       Zustand stores
  pages/        Home and Analysis
```

The wasm module runs in `src/lib/rizin/rizin.worker.ts`. The main thread talks to it through a typed RPC facade so the UI does not block.

[docs/design.md](docs/design.md) says what the interface is built on and how to add a view.

## Node

20.19 or newer. The repo pins 22.12 in `.nvmrc` and `.node-version`. Ubuntu apt Node 18 will not start Vite. See the root README.

```bash
git clone https://github.com/IndAlok/rzweb
cd rzweb
npm install
npm run dev
```

http://localhost:3000

## Before a PR

CI wants zero warnings.

```bash
npm run lint
npm run typecheck
RZWEB_UNPINNED_ENGINE=1 npm run build
```

Click through UI changes in the running app. Keep the diff to the thing you came to change. No dead code, no leaked listeners, no `any`. Match the surrounding style.

`mcp/test/commands.json` has a row for every command of Rizin. after a change run `node scripts/command-list.mjs`, which writes [docs/commands.md](docs/commands.md), and `npm --prefix mcp run test:commands` with the variables below, which types all of them through both servers.

## What GitHub runs

| workflow | pull request | `main`, or by hand |
| --- | --- | --- |
| [ci.yml](.github/workflows/ci.yml) | lint, types, the tests without an engine, the build on node 20 and 22, the online server on an empty machine | the same |
| [suites.yml](.github/workflows/suites.yml) | the tests with the engine, the local server, every command through the local and the online server, and the page suites in Chromium, all on Linux | also the upgrade from the published build and back, Firefox, WebKit and Safari, Edge and Firefox on Windows, the server on Windows, macOS and ARM with node 20, 22 and 24, and both clients against native Rizin |

`gh workflow run suites.yml --ref <branch>` starts the long list by hand. a newer commit stops the runs of the one before.

a failed suite keeps its log and a picture of the page for each failed check in the artifact `logs-<n>` of the run. to run one here:

```bash
RZWEB_BROWSER_BIN=google-chrome RZWEB_FIXTURES=<dir>/files RZWEB_CONTAINERS=<dir>/containers python3 scripts/run-suites.py chromium page:2/3
```

the suite `link` starts real AI clients beside the page. it needs `npm --prefix mcp run build` first.

`<dir>` is the unpacked `.github/samples.tar.xz`. [scripts/pack-samples.sh](scripts/pack-samples.sh) makes that archive from the generators of rzwasi. the engine is the commit of rzwasi that suites.yml names. it is built once and then comes from the cache.

### pictures of the views

`python3 scripts/run-suites.py chromium views` takes a picture of the start page and of every view in both themes, below `suite-logs/views-1/`. nothing compares them here.

for a comparison in each pull request, make a web project at [percy](https://percy.io) and add its token as the repository secret `PERCY_TOKEN`. the job `Pictures of the views` then sends the 34 pictures, on `main` too, because those are what a pull request is compared with. without the secret, also in pull requests from forks, it does nothing and passes.

### real phones and old browsers

nothing on GitHub runs there. [scripts/test-devices.py](scripts/test-devices.py) runs the page suites on devices of browserstack, against a build in [the lab](docs/server.md#the-lab):

```bash
npm run build:offline
RZWEB_SECRETS=<file with LAB_URL and LAB_KEY> python3 scripts/test-devices.py iphone safari-14 --parts compat,workbench
```

without names it runs everything on all devices, which takes hours. it needs the user name and the key of browserstack in the environment or in `~/.config/browserstack.env`. `device-logs/` then has a report and a picture for each part, and `results.jsonl`. started again it goes on with what has no report yet.

## Commits and PRs

Imperative subjects. `Fix hex view scroll sync` is the shape. Close issues with `Closes #123`. Fill the PR template.

## Security

Do not file public issues for vulnerabilities. See [SECURITY.md](SECURITY.md).

## License

Patches use the same license as the repo. See [COPYING.LESSER](COPYING.LESSER).
