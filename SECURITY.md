# Security Policy

## Reporting a vulnerability

Please report security vulnerabilities **privately** — do not open a public
issue.

- Use [GitHub private vulnerability reporting](https://github.com/IndAlok/rzweb/security/advisories/new), or
- Email alok16022006@gmail.com, or
- Reach a maintainer via the [Telegram community](https://telegram.dog/rizinweb).

We aim to acknowledge reports within a few days and will keep you updated on a
fix and disclosure timeline.

## Scope

RzWeb runs in the browser: binaries are loaded into WebAssembly memory and
browser storage (IndexedDB) and are **not uploaded to a server** unless you send
them. A build with an address in `online.json`, which can be a server of your own,
offers to send a project there, to analyze a program there and to share a project
as a link. Nothing goes there without your click, see
[the online server](docs/server.md).
Security-relevant areas include:

- The Rizin WASM sandbox boundary (see [rzwasi](https://github.com/IndAlok/rzwasi)).
- Cross-Origin-Isolation headers (COOP/COEP) required for the WASM runtime.
- Handling of untrusted binaries and project (`.rzdb`) files.
- The local MCP server in `mcp/` and the [online server](docs/server.md) in `server/`: files outside of the library,
  projects of other people, connections nobody asked for.

the local mcp server in `mcp/` opens no connection unless it is started with `--allow-network` or `--relay`, but its client may send tool results to a hosted model.
see [what leaves the machine](mcp/README.md#what-leaves-the-machine).

## Supported versions

This is an actively developed project, fixes are done on `main` and are deployed
continuously. Please test against the latest `main` before reporting.
