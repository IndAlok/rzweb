# Contributing

Report bugs and ideas as [GitHub issues](https://github.com/IndAlok/rzweb/issues/new/choose), or talk to us on [Telegram](https://telegram.dog/rizinweb). For a vulnerability, follow [SECURITY.md](SECURITY.md) instead of opening an issue.

## Set up

You need Node 20.19+ or 22.12+.

```bash
git clone https://github.com/IndAlok/rzweb
cd rzweb
npm install
npm run dev
```

Open http://localhost:3000.

| Folder | What is in it |
| --- | --- |
| `src/components/`, `src/pages/` | The React interface |
| `src/lib/rizin/` | The worker that runs Rizin, and sessions and projects |
| `src/stores/` | Zustand stores |
| `mcp/` | The local MCP server, and code that the page shares with it |
| `server/` | Installs and updates the online server |
| `scripts/` | Page suites and the offline build |

Rizin itself is compiled in [rzwasi](https://github.com/IndAlok/rzwasi). Report problems of the engine there.

## Before a pull request

```bash
npm run lint
npm run typecheck
npm test
RZWEB_UNPINNED_ENGINE=1 npm run build
```

- Try your change in the running app.
- Keep the diff to one thing and match the code around it. No dead code, no `any`.
- Write subjects like `Fix hex view scroll sync`, and close issues with `Closes #123`.
- If you change how a command works, run `node scripts/command-list.mjs` to update [docs/commands.md](docs/commands.md).

[docs/development.md](docs/development.md) shows how to build the engine, run the page suites and add a view.

## What GitHub runs

| Workflow | When | What |
| --- | --- | --- |
| [ci.yml](.github/workflows/ci.yml) | Pull requests and `main` | Lint, types, tests without an engine, the build |
| [suites.yml](.github/workflows/suites.yml) | Pull requests and `main` | Tests with the engine, every command, page suites in Chromium. On `main` also other browsers and systems |
| [newest-engine.yml](.github/workflows/newest-engine.yml) | Weekly | Everything with the newest engine, which `engine.json` takes when all pass |

If a suite fails, the artifact `logs-<n>` of the run has its log and pictures. `gh workflow run suites.yml --ref <branch>` starts the long list for a branch.

## License

Your contribution gets the license of the code it changes. See [License](README.md#license).
