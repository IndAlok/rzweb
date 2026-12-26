# RzWeb

<p align="center">
  <a href="https://telegram.dog/rizinweb">
    <img src="https://img.shields.io/badge/Telegram-Join%20the%20community-2CA5E0?style=for-the-badge&logo=telegram&logoColor=white" alt="Support & Discussion">
  </a>
</p>

<p align="center"><b>Supported by</b></p>

<p align="center">
  <a href="https://www.browserstack.com/open-source"><img src="https://img.shields.io/badge/Tested%20with-BrowserStack-F37D2A?style=flat-square&logo=browserstack&logoColor=white" alt="BrowserStack"></a>
  <a href="https://sentry.io/for/open-source/"><img src="https://img.shields.io/badge/Sponsored%20by-Sentry-362D59?style=flat-square&logo=sentry&logoColor=white" alt="Sentry"></a>
  <a href="https://www.mintlify.com/oss-program"><img src="https://img.shields.io/badge/Mintlify-OSS%20Program-0D9373?style=flat-square&logo=mintlify&logoColor=white" alt="Mintlify OSS Program"></a>
  <a href="https://snyk.io/open-source/"><img src="https://img.shields.io/badge/Secured%20with-Snyk-4C4A73?style=flat-square&logo=snyk&logoColor=white" alt="Snyk"></a>
  <a href="https://app.ona.com/#https://github.com/IndAlok/rzweb"><img src="https://ona.com/build-with-ona.svg" alt="Build with Ona"></a>
</p>

<p align="center">
  <a href="https://leaflow.net/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://leaflow.net/badges/sponsored-en-dark.svg" />
      <source media="(prefers-color-scheme: light)" srcset="https://leaflow.net/badges/sponsored-en-light.svg" />
      <img alt="Sponsored by Leaflow" src="https://leaflow.net/badges/sponsored-en-light.svg" height="40" />
    </picture>
  </a>
</p>

<p align="center"><a href="https://www.simafri.com/en/">Hosting sponsored by Simafri (managed VPS)</a></p>

RzWeb is a browser UI for [Rizin](https://rizin.re) compiled to WebAssembly. You drop a binary in. Analysis stays on this machine. Rizin runs in a Web Worker, so the page stays usable while it works. A long command such as `aaa` keeps the other views of its tab waiting until it ends or you stop it.

Each open binary is a project. Artifact bytes, a current `.rzdb`, and a short revision history live in IndexedDB. Home can resume a hash or start a new project on the same file. One tab is one worker. Close the tab and that core dies.

The WASM build comes from [rzwasi](https://github.com/IndAlok/rzwasi). It has the plugins of Rizin's catalog built in: the jsdec decompiler (`pdd`), register descriptions of microcontrollers (`svd`), and the processors of Siemens S7 (`mc7`), Kalray KVX, ZPU and Jaguar GPU. **Info** lists the plugins of the engine, and **Settings, Runtime** their commits and licenses. Decompiler view uses jsdec for the functions that it can read, otherwise `pdf` with `asm.pseudo`, and says why. Architectures without pseudo syntax, such as RISC-V, get plain disassembly.

An MCP server lives in [`mcp/`](mcp/). Same wasm, contexts on disk. Point any MCP client at it. it sends nothing itself unless you allow it, but a client with a hosted model passes the answers on to that provider. it can also [work on the file in a browser tab](mcp/README.md#a-file-in-a-browser-tab). See that folder.

## Featured in

- [The Hacker News weekly recap](https://thehackernews.com/2026/01/weekly-recap-firewall-flaws-ai-built.html#-cybersecurity-tools), January 2026, in Cybersecurity Tools
- [Programmer Weekly issue 284](https://www.programmerweekly.com/p/programmer-weekly-issue-284-january-22-2026), 22 Jan 2026, in Tools

<a href="https://trendshift.io/repositories/20765" target="_blank"><img src="https://trendshift.io/api/badge/trendshift/repositories/20765/daily?language=TypeScript" alt="IndAlok%2Frzweb | Trendshift" width="250" height="55"/></a>

## Screenshots

**Homepage**

![Homepage](public/Homepage.png)

**Terminal**

![Terminal](public/Terminal.png)

**Disassembly**

![Disassembly](public/Disassembly.png)

**Decompiler**

![Decompiler](public/Decompiler.png)

**Cross-references**

![Cross-references](public/Xrefs.png)

**Control flow graph**

![Graph](public/Graph.png)

**Hex dump**

![Hex Dump](public/HexDump.png)

**Strings**

![Strings](public/Strings.png)

**Imports**

![Imports](public/Imports.png)

**Exports**

![Exports](public/Exports.png)

**Sections**

![Sections](public/Sections.png)

**Binary info**

![Binary Info](public/BinInfo.png)

## What is in the app

- Tabs, each with its own worker
- Project search, rename, fork and revision history. Each revision says what was edited, and a list keeps the last 1,000 edits by name
- Explorer with filter, order and export for types, calling conventions, symbols, entry points, header fields, file hashes, versions, segments, mapped ranges, relocations, libraries, classes with their members, highlights, analysis hints and marks for data, text and records. Each table tells where its rows come from
- Analysis in three depths, or as single passes on the whole file or a range. An open project can go deeper or run again with **Run analysis**
- Edits of functions, blocks, prototypes, variables and C types, and of how an instruction is decoded and shown
- Comparison with a saved revision or another project: functions with their blocks, instructions and variables, references, comments, names, types, hints and marks
- Terminal with catalog autocomplete. Several pasted lines are shown before they run
- <!-- commands -->of the 2135 commands of rizin 1858 work, 6 need a step that the answer names and 271 cannot run in a browser and say what does the same. 73 forms of the syntax work.<!-- /commands --> [The list, with an example of each](docs/commands.md)
- Command help that is searched by what a command does. Open the palette with Ctrl/Cmd+K and type `?rename`
- Rizin's own settings for the open project in **Settings**, Engine. They are saved with the project
- Work in other tabs is listed in the footer and can be cancelled there
- C headers, also several that include each other, as types and prototypes. Types for functions, their variables and data at an address, with arrays and callbacks
- Disassembly, decompiler, xrefs, CFG, hex, strings, imports, exports, sections, bin info with library versions, Windows version strings and ELF notes
- [Scripts](#scripts) of Rizin commands or JavaScript, with one step that undoes a run
- An assistant for people with a key of their own (Anthropic, OpenAI, OpenRouter, Google or a compatible address) or a model on their computer. Nothing is sent before the first question, then the question and what the tools return go to that provider. Each change is shown with before and after and waits for **Apply**, commands are off until they are allowed, and one step undoes the changes of a question
- Themes. Terminal and graph follow the active one
- Palette (`Ctrl`/`Cmd`+`K`), view shortcuts (`Alt`+`1`..`9`), back and forward (`Alt`+`Left` and `Alt`+`Right`)
- Snapshot, history, and `RZWEBPRJ` export that embeds the binary
- Hex and write-mode patches, then save the file

The available loaders depend on the Rizin build. The local runtime uses x86-64 as the fallback for headerless data, matching the native Linux x86-64 reference. Confirm the architecture and bit width before interpreting a raw file.

## How it works

1. Open the app.
2. Drop a binary, or take **Try a sample**, a small program built from `samples/harbour.c`. Resume the old project or start a new one.
3. The worker mounts the file. Analysis runs as a job on that tab. On a program of 158 KB, `aa` took 0.1 seconds and covered 13% of the code, `aaa` 0.6 seconds and 79%, `aaaa` 0.5 more seconds and 94%. **Run analysis** shows the time and counts of the last runs. Names, comments and marks survive another run, and removed functions stay away.
4. Snapshot or export `RZWEBPRJ` when you want a copy. History applies an older `.rzdb` onto the open file.

The browser workspace saves projects in IndexedDB. Back up important work before clearing browser storage.

**Save project** downloads a `.rzwebprj` containing the current binary image, native project, runtime label, completed analysis depth and a SHA-256 checksum. Edited files also carry their original bytes and undo history, and every project its notes, tags, bookmarks, saved searches, attached debug records and list of edits. Older revisions stay in the browser. The checksum detects corruption. It does not authenticate the author. **Project history** also offers v1 export for older RzWeb clients and native `.rzdb` export for use with the matching binary. **Export without file** leaves the binary out, to share names, notes and analysis but not the program. It opens where the same file is in the library, and names that file where it is not. A project with changed bytes needs its file. Older bundles with a `.rzdb` extension still open. A native project can be compressed (`prj.compress`). One saved here opens only with the file it was saved from. One saved elsewhere has no file identity, so verify the binary before applying it.

## Scripts

The Scripts view runs a list of Rizin commands, or JavaScript when the name ends in `.js`. A script works on the open project, and everything else in that tab waits until it ends. **Stop** ends it early.

- A line that Rizin cannot read or does not know ends a list of commands, and later lines do not run. A line that only fails does not end it. The result says which of the two happened.
- What a script did to the project is one line in its list of edits. **Undo script changes** takes all of it back in one step: names, comments, bytes, analysis, settings, the address and the edit lock. The offer stands until something else changes the project. Changes made before an error are kept, and the same step undoes them.
- The project is saved shortly after the script. Edits made right before it keep a revision of their own.
- JavaScript is trusted code with the same access as the page, unless it is an [extension](#extensions). It can wait for up to 60 seconds, for a timer or a request, and is stopped when it prints more than the limit for command output in Settings. Global names that it sets are gone afterwards.
- `cmdj` and `callj` return integers above 2^53 as decimal text. A BigInt prints as hex.

An analysis counts the same from a script, from the terminal and from **Run analysis**. This recipe ends with `aaa` done, `main` listed as `renamed` and the page at that function, and the project opens like that later:

```text
aa
aaa
afn renamed @ main
s main
```

The terminal also takes it as one line with `;` between the commands. A stage counts only after the one before it, in the order `aa`, `aaa`, `aaaa`.

In JavaScript, `rz` has these calls. `rz.apiVersion` goes up when one of them changes. An address is a number, a BigInt, text like `0x401000`, or the name of a function or flag. Above 2^53 a number is not exact and is refused.

| Call | Returns | Access | Example |
| --- | --- | --- | --- |
| `apiVersion` | The version of these calls, now 1. | any | `return rz.apiVersion` |
| `cmd(command)` | The output as text. Fails when the command fails. | commands | `return rz.cmd('afl~main')` |
| `cmdAt(command, address)` | The same at an address or name, without moving there. | commands | `return rz.cmdAt('pd 3', 'main')` |
| `cmdj(command)` | The parsed JSON of a command that ends with j, null without output. Integers above 2^53 are text. | commands | `return rz.cmdj('aflj').length` |
| `call(command)` | The same as cmd. | commands | `return rz.call('afl~?')` |
| `callj(command)` | The same as cmdj. | commands | `return rz.callj('iIj').arch` |
| `result(command)` | status, output, error, stderr, truncated and durationMs, also when the command fails. | commands | `return rz.result('zz').status` |
| `log(...values)` | Nothing. Prints text, and other values as JSON. console.log does the same. | any | `rz.log('sections', rz.records('iSj').total)` |
| `help(command)` | name, summary, description and args of a command, or null. | any | `return rz.help('afl').summary` |
| `capabilities()` | version, variant, decompilers, commandCount, achievedDepth, writeMode and maxOutputBytes among others. | any | `return rz.capabilities().decompilers` |
| `listFunctions(offset?, limit?, query?)` | A page with total, offset, limit and items. Each has name, address, size and nbb, the number of blocks. 100 items unless limit asks for more, or Infinity for all. | records | `return rz.listFunctions(0, 5, 'main').items` |
| `listStrings(offset?, limit?, contains?)` | A page like that. Its items have addr, string and length, and guess where it is probably code or a table read as text. addr is null for text outside memory. | records | `return rz.listStrings(0, 5).items` |
| `records(table, offset?, limit?, query?)` | A page of a table of the Explorer by its command, such as isj, irj or axlj. Its items have record, address, destination and file_offset. | records | `return rz.records('isj', 0, 5, 'main').items` |
| `disassemble(address, count?)` | Rows with address, bytes, text, call, jump, references and flags. 64 rows unless count asks for up to 256. | listing | `return rz.disassemble('main', 3)` |
| `functionBriefing(address)` | summary, prototype, vars, xrefs, strings and decompile of one function. | listing | `return rz.functionBriefing('main').summary` |
| `decompile(address, engine?)` | code, engine, addresses of the lines and a notice. engine is auto, pdg, pdd, pdc or pseudo. | listing | `return rz.decompile('main').code` |
| `bytes(address, length)` | A Uint8Array with up to 1 MiB. It is shorter where the memory map ends. | bytes | `return rz.bytes('main', 4)` |
| `rename(address, name)` | address, previous, value and changed. The address is the start of a function. | edits | `return rz.rename('main', 'start')` |
| `comment(address, text)` | address, previous, value and changed. An empty text removes the comment. | edits | `return rz.comment('main', 'starts here')` |

### Extensions

A script in JavaScript is an extension when its first comment has a line with `@extension`. It adds a table to the Scripts view, or makes a file to download. This one lists functions by size:

```js
// @extension Functions by size
// @version 1.0
// @api 1
// @kind panel
// @access records

const { items } = await rz.listFunctions(0, Infinity);
items.sort((a, b) => b.size - a.size);
return {
  columns: ['name', { title: 'address', kind: 'address' }, { title: 'size', kind: 'number' }],
  rows: items.map(item => [item.name, item.address, item.size]),
};
```

Give it a name that ends in `.js`. A new list of scripts already has two more, `largest-functions.js` and `symbols.js`.

| Line | Value |
| --- | --- |
| `@extension` | Its name, up to 60 characters. |
| `@version` | Its version, up to 20 characters. |
| `@api` | The `rz.apiVersion` that it was written for. |
| `@kind` | `panel` returns `{ columns, rows }` with up to 100 columns. A column is a title, or `{ title, kind }` where kind is address, file, number or text. `exporter` returns `{ name, content }` with text or a Uint8Array. |
| `@access` | Any of records, listing, bytes and edits. Without the line it reads nothing of the project. |
| `@seconds` | How long it may run, 1 to 60. The default is 10. |
| `@megabytes` | How much it may return and print, 1 to 64. The default is 4. It can print up to 10000 times. |

An extension runs in a worker of its own and cannot reach the network, browser storage or the page. Browsers cannot limit its memory, so one that fills it can end the tab. It has the calls above that its access covers, never the ones marked commands. Each call returns a promise, so write `await` before it. Its renames and comments are made together once it has ended without an error, and **Undo script changes** takes them back.

RzWeb asks before the first run of an extension, and again when its text has changed. **Settings**, General lists the ones you allowed, with a switch for each and one for all.

### Plugins of your own

A plugin of Rizin written in C or C++ works here once it is compiled to WebAssembly: commands, processors, file formats, everything that Rizin loads. The kit has the headers of this engine, the options for the compiler and two examples with their source. Its readme names the compiler and the command.

- page: **Settings**, Runtime, Plugins of your own. **Get the kit** downloads it, **Add plugin** tries the file in an engine of its own and keeps it when Rizin takes it. From then on every file opens with it, until you switch it off or remove it
- [local server](mcp/README.md): `--plugin /path/to/hello.so`
- for one session: attach the file under **Files** and type `L hello.so` in the terminal. `L-` unloads it by its name

A plugin reads and changes what the session holds. It has no network, no other program and no file of your computer. It fits one version of Rizin, so compile it again with the kit of the new one after an update. A plugin compiled for an operating system does not load, and the message says so.

## Limits

- No `ptrace` in the browser.
- One `RzCore` per live context. It runs one command at a time.
- Cancel, Stop and Ctrl+C end a command where Rizin looks for them, often within a second. An unfinished analysis stage is undone. A few commands never look, such as `p8` over millions of bytes, and a page without cross-origin isolation cannot ask. The app then offers to restart the engine from the last save.
- Live restore requires `rzweb_apply_project`. Cold open can use the older path-based loader.
- Explorer JSON preserves integers above JavaScript's safe range as decimal strings.
- rz-frida attaches to running programs and rz-silhouette opens a network connection of its own, so neither of them runs here.

## browsers

| browser | oldest version | systems it reaches | how it was checked | what is missing there |
| --- | --- | --- | --- | --- |
| chrome, edge, opera, samsung internet | 87 | windows 7 and 8, android 7.1, macos 10.12 | chrome 87 itself on macos 10.10 passes the desktop parts of [support](docs/support.md#browsers), the same suites in chromium 156 without everything that 87 lacks | the engine on older systems, see below |
| firefox | 78 | windows 7, macos 10.9 | firefox 78 itself on macos 10.11 passes the desktop parts of [support](docs/support.md#browsers), the same suites in firefox 153 without everything that 78 lacks | a running command cannot be stopped, only the engine restarted (from 79 on it can) |
| safari | 14.1 | macos 10.14, ios 14.5 | safari 14.1 itself on macos 11 passes the desktop parts of [support](docs/support.md#browsers), the same suites in webkitgtk 2.54 without everything that 14.1 lacks | the same until 15.2 |

chrome before 105 asks the system which certificates to trust. macos before 10.12.1 and android before 7.1.1 do not know the one of github pages, where the engine of the public site lies. chrome 87 on macos 10.10 shows the page there and says that the engine could not be reached. firefox brings its own certificates and works, and so does a copy that has the engine on its own site.

the build turns the syntax down to es2020, reads every script that it wrote with a parser of that year, and stops when one of them holds anything newer. styles that these browsers would drop get a plain rule beside them (`scripts/css-fallbacks.mjs`). what they lack is listed in `scripts/old-browser-gaps.json`, taken from the browser data of mdn. an older browser, or one without webassembly, gets a sentence that says which one to use, before it loads anything else.

the first releases of safari 14.1 can hang when a site opens its database for the first time. reload the page then.

### places that refuse something

opening, reading, searching and exporting work in all of them, also when they come together.

| what is refused | what happens | what the page says |
| --- | --- | --- |
| the isolation headers, shared memory | a long command or script ends with a restart of the engine, which opens the last save | the button and the terminal offer the restart |
| scripts from memory, by the [content policy](#content-policy) | the engine loads from its address, no JavaScript scripts and no extensions | this site does not allow them |
| the right types of wasm and json files | nothing changes | nothing |
| https | no offline use, a copy goes the old way | settings: not possible without https |
| the database, for example in a private window | files and project files open in memory, exports work | this browser saves nothing for this site |
| room for another project | the file opens in memory when you want | there is no room for it, with the way to free some |
| local storage | settings last until the page closes | the settings say so |
| the clipboard | the copy goes the old way | could not access the clipboard, when that is refused too |
| webgl | the terminal draws without it | nothing |
| service workers | every start needs the server | settings: not possible here |
| new windows | the licenses are saved as a file | nothing |

file system access and web locks are not needed. without locks a job holds a small database open instead, so that two windows still do not write one project at the same time.

## Manual checks

After running the automated tests, check these workflows in the browser.

- Two tabs. Rename in A, switch to B and back. The rename is still in A.
- Cold `RZWEBPRJ` from Home.
- Restore an older snapshot from history.
- Depth 2 job banner. Cancel during `aaa`. The results of `aa` stay.
- Missing `rzweb_apply_project` shows the apply-project notice.

## Run it locally

Node 20.19+ or 22.12+. Ubuntu apt `nodejs` is 18. Vite then dies with `crypto.hash is not a function`. The repo pins 22 in `.nvmrc`.

If `node -v` still prints v18:

```bash
mkdir -p "$HOME/.local"
curl -fsSL https://nodejs.org/dist/v22.23.2/node-v22.23.2-linux-x64.tar.xz -o /tmp/node22.tar.xz
tar -xJf /tmp/node22.tar.xz -C "$HOME/.local"
ln -sfn "$HOME/.local/node-v22.23.2-linux-x64" "$HOME/.local/node"
export PATH="$HOME/.local/node/bin:$PATH"
```

Put that `export` in `~/.bashrc` so new terminals keep it.

```bash
cd rzweb
node -v
npm install
npm run dev
```

`node -v` must print v22. Open http://localhost:3000. The dev server loads the latest rzwasi build from GitHub Pages. Leave `VITE_WASM_BASE_URL` unset unless you are testing a local dist.

### engine of a deployed site

`npm run build` and `build.sh` pin the engine that `engine.json` names, and the app refuses any other bytes. to ship a new engine:

1. push rzwasi. its deploy adds `engine/<id>/` to the pages site and prints the manifest digest in the job summary.
2. put that digest in `engine.json` and rebuild.

earlier directories stay online, so a deployed site keeps its engine when a newer one is published. the build stops when `engine.json` has no digest or the host serves something else. for local work and ci, `RZWEB_UNPINNED_ENGINE=1 npm run build` takes whatever the host serves, without any check. to pin an engine on another host, set `VITE_WASM_BASE_URL` and `VITE_RIZIN_MANIFEST_SHA256`.

[the online server](docs/server.md) keeps a second copy with smaller downloads. the page asks it only when the first host fails or brings less than 2 mb in ten seconds, and checks the same digests. its address stands in `online.json`. without that file's host the page works as before.

to serve the site below another path, add it to the build: `npm run build -- --base=/tools/rzweb/`, or `npm run build:offline -- --base=/tools/rzweb/`, and put `dist/` into that folder. every path of one origin shares the saved projects and settings, the offline files are kept apart.

### check what was published

```sh
node scripts/check-site.mjs https://example.org/ dist
RZWEB_SITE=https://example.org/ RZWEB_BROWSER=chromium npm run test:offline
```

the first compares every file, both licenses, the engine and the headers with the build in `dist/`, or without it with the list of an offline build. the second opens a sample with the files of the site in a browser.

### go back to an earlier build

keep the hashed files of the build before in `assets/`: a browser that comes back can still ask for them.

- to an earlier offline build: publish its `dist/`. visitors get it like an update, once all tabs are closed. their projects stay.
- to a build without offline use: also publish `scripts/remove-offline.js` as `offline.js`. without it, visitors with an offline copy never see the change. it removes that copy once their tabs are closed, projects and settings stay.

### content policy

the built page brings a policy: scripts come only from the site itself, and nothing in a file can add one. connections stay open, because people name their own model, symbol and local servers. `public/_headers` adds what only the site can say: no other site may show RzWeb in a frame. a site that closes connections as well needs at least this, written for a `_headers` file:

```text
/*
  Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval' 'sha256-wPK9vsalHRPjxI6kCBl1fbgK62OwCrcksoNgW9iO4LY='; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' blob:; worker-src 'self' blob: data:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'
/assets/rizin.worker-*
  ! Content-Security-Policy
  Content-Security-Policy: default-src 'self'; script-src 'self' blob: 'wasm-unsafe-eval' 'unsafe-eval'; connect-src 'self' blob:; object-src 'none'
```

- without `'unsafe-eval'` in the second line there are no JavaScript scripts. Rizin scripts still run.
- without `'unsafe-eval'`, the `sha256` and `data:` in the first line there are no extensions.
- a normal build loads the engine from another host: add that host to `connect-src` in both lines. an offline build brings its own.
- the parts for the [online server](docs/server.md) need the host in `online.json` in `connect-src` of the first line.
- the assistant asks its provider from the page: add the address of each provider that people may use to `connect-src` of the first line, for example `https://openrouter.ai`.
- **Find debug file** asks a symbol server from the page: add `https://debuginfod.elfutils.org`, or the address of your own, to `connect-src` of the first line.
- an [AI client that works on a tab](mcp/README.md#a-file-in-a-browser-tab) needs `http://127.0.0.1:*` in `connect-src` of the first line, and with a [relay](docs/relay.md) its `wss://` address.

`RZWEB_WITHOUT=policy` serves the offline build with these lines and fails when a browser reports anything against them.

## Local runtime and offline build

Use a packaged [rzwasi](https://github.com/IndAlok/rzwasi) build with `manifest.json`. The offline build checks the sizes and SHA-256 digests of both runtime files and puts them under a versioned path in `dist/`. Serve that directory over local HTTP. The server can run without internet access. A normal web build loads the [pinned engine](#engine-of-a-deployed-site) from its host.

The offline worker verifies the packaged manifest against a digest embedded in the app and checks both runtime files before loading them. Export important projects separately. The browser may evict local storage.

Settings, Storage shows whether the installation is complete, still running or failed, and why. it needs about 53 MB of site storage, and an update needs that much again next to the installed version. an install that the browser stopped goes on where it was. "Remove offline files" lasts until you choose "Install for offline use".

the function signatures of rizin come with the engine, 50 MB for all formats and processors. an analysis loads those that fit its file, 19 MB at most, compares them with the manifest and keeps them for the next file and for work without a connection. when some do not arrive, the analysis goes on and the page says that library functions may have no names.

if a new version doesn't start, open `/offline-recovery.html` on the same address and choose the previous one. saved projects stay. it may not open a project that the newer version saved: it says so, leaves the project as it is, and the newer version opens it again.

an update waits until every RzWeb tab is closed, and the page says when one is ready. firefox brings open tabs back after a restart, so close them before you quit it.

the package needs the `LICENSES.txt` that rzwasi writes next to its manifest. the terms of the app are in `licenses.txt`, and Settings links to both.

```sh
export RZWEB_WASM_DIR="$(realpath ../rzwasi/dist)"
npm run build:offline
npm run preview
```

the preview opens at http://localhost:4173, away from the dev server, because the offline worker takes over its whole origin. if http://localhost:3000 still shows an earlier preview, choose "Remove offline files" in Settings there.

For the integration test on Linux x86-64, keep the same environment and run

```sh
sample=$(mktemp)
echo 'static int inc(int x){return x+1;} int main(void){return inc(2);}' | cc -O0 -no-pie -x c - -o "$sample"
RZWEB_TEST_ELF="$sample" npm test
rm "$sample"
```

With either variable missing, Vitest skips the runtime case. The [table of what is supported](docs/support.md) says what is compared with native Rizin.

### Native and workspace checks

[from an empty folder to a release](docs/reproduce.md) has every step in one text.

For a complete run of the synthetic comparison suites, install dependencies in RzWeb and `mcp/`, build the [native session adapter](https://github.com/IndAlok/rzwasi#native-session-adapter) in the matching Linux release and use Node 22 or newer. The runner uses the sibling rzwasi checkout by default. Set `RZWASI_DIR` to use another checkout.

```sh
RZWEB_NATIVE=/path/to/native/bin/rizin npm run test:native
```

The command verifies the runtime, generates fresh fixtures, runs the packaged tools and both client suites, then compares native CLI, native session and restored project results. It prints the directory containing the JSON lines, CSV files and fixtures. Offline browser tests run separately (see [below](#upgrade-and-benchmark)). The generated `inventory.json` ties each recorded check to a specific runtime manifest. Set `RZWEB_PREVIOUS_INVENTORY` to a prior report to detect regressions.

An engine package brings the report of its own comparison as `inventory.bin`, and every build takes it along. A run as above also covers the MCP tools and the views of the page. To show that one in Settings, point the offline build at it and at the same runtime.

```sh
RZWEB_INVENTORY=/path/to/reports/inventory.json npm run build:offline
```

The build verifies the runtime digest, report schema and status counts, and says when there is no report. The app verifies the report's digest on first use.

#### Running individual checks

Generate the [comparison fixtures](https://github.com/IndAlok/rzwasi#native-comparison-matrix) with the sibling rzwasi checkout. Use absolute paths for the workspace tests.

```sh
export RZWEB_WASM_DIR="$(realpath ../rzwasi/dist)"
export RZWEB_FIXTURES="$(mktemp -d)"
python3 ../rzwasi/fixtures.py "$RZWEB_FIXTURES"
export RZWEB_TEST_ELF="$RZWEB_FIXTURES/tiny"
export RZWEB_NATIVE=/path/to/native/bin/rizin
npm test
(cd mcp && npm test)
npm run build:offline
npm run test:offline
```

the parts for the online server are tested against a real one on this computer, with a build of its own:

```sh
(cd mcp && npm run build)
VITE_ONLINE_SERVER_URL=http://127.0.0.1:8790 npm run build:offline
python3 scripts/run-suites.py chromium online
```

The native checks cover the Explorer on a debug ELF and compare raw maps, bytes and instructions for eight profiles. Raw mode bypasses format detection. Choose the architecture and base address before opening the file. The project keeps that interpretation through forks and v2 exports. The [table of what is supported](docs/support.md) lists the tested configurations.

#### upgrade and benchmark

keep the `dist/` of an earlier release to check the upgrade. the test corrupts an update, kills the browser half way through the next one, then opens each release with a project of the other while the server is down.

```sh
RZWEB_OFFLINE_UPGRADE_FROM=/path/to/earlier/dist python3 scripts/test-offline-upgrade.py
```

saved projects have a test of their own. it saves some with the published site (commit `0341d7f`), opens them in `dist/` on the same address, takes the work back to the published site as v1 files and comes back with the work of both. on the way it kills the browser in the middle of the database upgrade, of saves and of an analysis. the `published` job in [suites.yml](.github/workflows/suites.yml) shows how to build the published site.

```sh
RZWEB_RELEASED_DIST=/path/to/published/dist python3 scripts/test-migration.py
```

`RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-large.mjs npm run test:offline` takes a file of 101 MiB through saving, editing, searching, restoring and every export. `RZWEB_LARGE_MIB=3072` makes it 3 GiB, which takes about an hour and needs 10 GiB of disk.

with `RZWEB_NATIVE` set, the benchmark opens, analyzes, saves and reopens generated programs of 1, 10, 50 and 100 MiB. they have 30 functions and about 280 strings per MiB. one round at 100 MiB takes about two minutes on four cores, and longer when other programs keep them busy.

```sh
RZWEB_BENCH_RUNS=20 RZWEB_BENCH_RESULT=benchmark.json npm run test:offline
```

`node scripts/compare-benchmark.mjs before.json benchmark.json` lists every median, p95 and memory peak that grew by more than 10 %. it refuses results of another machine or browser and leaves out measures with fewer than 20 runs. give it a second pair of files for another round, and only what grew in both is listed. each result keeps its day, the commit of the page, the digest of the engine, machine and browser, and the first lines say them for a table.

`RZWEB_LATENCY_RUNS=20` measures the page instead: opening a function, going back to it, switching views and files, scrolling and filtering, also while this or another file is analyzed. it warns when the first feedback takes more than 100 ms or something shown before takes more than 200 ms. the result also has the bytes copied between page and worker and the storage used. `RZWEB_BENCH_RESULT=page.json` keeps it for `compare-benchmark.mjs`. a release is compared with the one before it, both measured on the same quiet machine.

`RZWEB_TAB_CYCLES=50` opens and closes a file 50 times. it fails when a worker or a request is left over, or when the browser uses 25 % more memory after the last cycle than after the tenth.

`RZWEB_KEEP_WORKERS=1` leaves the workers of closed files running, which shows that the memory limit catches them.

`RZWEB_BENCH_SIZES=1,10` limits the sizes. all of them use firefox unless `RZWEB_BROWSER` says `chromium` or `webkit`.

[measure.yml](.github/workflows/measure.yml) does all of this for a release. start it by hand in the actions of the repository. it builds the published site and this one, measures both in turns on the same machine for each browser and size, and prints the tables with commit, digest, machine and day in its last job. on one computer `scripts/measure.py` does the same for one browser:

```sh
export RZWEB_BROWSER_BIN=/usr/bin/chromium RZWEB_BENCH_PROGRAMS=programs
RZWEB_NATIVE=/path/to/rizin python3 scripts/measure.py programs programs
python3 scripts/measure.py run chromium compare --before /path/to/published/dist --after dist
python3 scripts/measure.py run chromium page --after dist
python3 scripts/measure.py run chromium files --after dist
python3 scripts/measure.py tables measurements
```

## When something fails

| message | cause and what to do |
| --- | --- |
| `This browser is too old for RzWeb:` | The sentence names the oldest versions that work, see [browsers](#browsers). Every browser on an iPhone or iPad depends on the version of iOS. |
| `RzWeb needs WebAssembly, which is turned off` | Allow WebAssembly for this site, for example outside of Lockdown Mode. |
| `Rizin could not be loaded.` | The end of the message says why. When it is the network, reload the page once, then look [behind a proxy](#behind-a-proxy). A `HTTP` number is the answer of the host or of a proxy. |
| `Rizin initialization timed out` | Nothing has arrived for 90 seconds. Reload the page on a better connection, or use an [offline build](#local-runtime-and-offline-build). |
| `Rizin can use 2 GiB of memory in a browser` | Open the file with a smaller analysis depth, or without analysis, and analyze single functions. Close other files. |
| `Rizin used all of its` | The engine is full and has stopped. Reopen the last saved revision and analyze or list less at once. |
| `This browser saves nothing for this site.` | A private window, or a setting that blocks site data. Allow it for this site, or export the project before you close the page. |
| `Incompatible Rizin session ABI.` | The engine is older or newer than the page. Build both from the same release, or leave `VITE_WASM_BASE_URL` unset. |
| `Runtime manifest mismatch.` | The host serves another engine than the one the page was built with. Publish that engine again, or build the page with the digest of the new one. |
| `engine.json names no engine.` | The build has no digest to trust. Enter the one that the rzwasi deploy printed, or set `RZWEB_UNPINNED_ENGINE=1` for local work. |
| `Runtime does not match the manifest` | The package in `RZWEB_WASM_DIR` was changed or is not complete. Extract it again. |
| `This engine package has no LICENSES.txt.` | The package is from an older rzwasi. Package it again. |
| `There is no room left in this browser.` | Free space under **Project storage** on the home page. What is saved stays. |
| `An older RzWeb window still uses this storage.` | Close the other windows of this site and retry. |
| `A newer RzWeb has opened this storage.` | This window is from before an update. Reload it. |
| `This project was saved by a newer version of RzWeb.` | Update the page, or export the project as v1 where it was saved. |
| `Project checksum mismatch.` | The project file is damaged. Take another copy of it, or an older revision in **Project history**. |
| ` is still running. Press Ctrl+C again to restart the engine.` | The command does not look for a stop, or the site is served without the headers in `public/_headers`. The restart opens the last save. |

### behind a proxy

- the page loads the engine from the host in `engine.json`, and from the one in `online.json` when that fails. a proxy or blocker has to let one of them through, with files of 48 mb. the signatures lie in `engine/data` beside it. an [offline build](#local-runtime-and-offline-build) on a server of your own network needs neither.
- `Runtime manifest mismatch.` on one network only means that something there changes the files or answers with a page of its own. ask for an exception for the host.
- a proxy in front of your own copy has to pass on the headers in `public/_headers`. `node scripts/check-site.mjs <address> dist` names each one that is missing.
- a proxy that opens https needs its certificate among the trusted ones of the system, or of firefox.
- `npm install` follows `HTTPS_PROXY`. for the server see [its own list](mcp/README.md#behind-a-proxy).

Tests that say `skipped` need an engine or samples. Set the variables under [running individual checks](#running-individual-checks).

## Community

[Telegram](https://telegram.dog/rizinweb)

Built by [IndAlok](https://github.com/IndAlok). Powered by [Rizin](https://rizin.re).


This project is tested with BrowserStack.

## License

License: LGPL-3.0

### Working offline

Serve the offline build on localhost or HTTPS, best at the root of an origin of its own, or in the folder that it was built for. Use the COOP and COEP headers in `public/_headers` and a fallback to `index.html` for `/analyze`. The first visit installs a service worker that verifies and caches the app, worker, runtime and manifest. Keep the server available until installation finishes. Close all tabs on that origin to allow a newer worker to activate. Browser storage limits and eviction can remove offline data.

With Firefox and Python 3.9 or newer, run the following after building offline.

```sh
npm run test:offline
python3 scripts/package-offline.py ../rzwasi/rzweb-0.10.0-offline.zip
```

Firefox is the default. Set `RZWEB_BROWSER=chromium` for headless Chromium or `RZWEB_BROWSER=webkit` for WebKitGTK MiniBrowser on a graphical desktop. Keep that window in front, because WebKit shows no focus in any other. Set `RZWEB_BROWSER_BIN` to the executable path if the command is outside PATH.

The smoke test uses a temporary profile. Its server stops serving app resources once the worker takes control. The packager checks the archive against the worker's resource list and the runtime manifest.

Run `python3 scripts/run-suites.py chromium exchange` with `RZWEB_NATIVE` and `RZWEB_WASM_DIR` set to add a local SDK round trip. Build `mcp/` first. The harness exchanges its own synthetic project over loopback and compares the saved function list, comments and main instruction with the matching native session driver. This test-only route is absent from the application.

`python3 scripts/run-suites.py chromium` runs every suite, or the ones you name, each with a fresh profile, and lists at the end what failed. it needs `RZWEB_FIXTURES` and `RZWEB_CONTAINERS`, the folders in `.github/samples.tar.xz`. one after the other they take about 20 minutes in chromium, 28 in firefox and 45 in webkit on a machine of github. a new `scripts/test-<name>.mjs` is found by its first lines.

`python3 scripts/qualify.py <engine package> <offline build> <new folder>` runs all checks of a release and writes one report. it builds nothing. what could not run is listed, and then the answer is not good but incomplete.

`python3 scripts/release.py <folder of all releases> <reports>` makes a new folder there out of such a report, or one of each variant: the engine, the offline build, the report, the native inventory, the differences, the compressed comparison, the changes, what is supported and `SHA256SUMS`. it refuses a report with a failed check and archives of another engine, says what was not checked, and never touches an earlier release. nothing is uploaded.

the same suites take these switches:

- `RZWEB_DEV=1` opens a sample with the dev server.

- `RZWEB_MEMORY_MAX=2048M` limits the memory of the browser on linux with systemd. `scripts/test-memory.mjs` is the suite for it. firefox uses 1.4 GiB with its file of 50 MiB.
- `RZWEB_OLD=chrome87`, `firefox78` or `safari14` (with `RZWEB_BROWSER` as chromium, firefox or webkit) takes away what that version lacks before the page starts.
- `RZWEB_WITHOUT=all`, or some of `isolation,types,policy,scripts,secure,projects,room,settings,clipboard,webgl,offline,windows`, refuses these. `scripts/test-restricted.mjs` is the suite for it.
- `RZWEB_TRANSLATE=fonts` or `texts` translates the page while it works, the way chrome or the others do. `scripts/test-translate.mjs` checks that nothing gets lost and that names, addresses and commands stay as they are.
- `RZWEB_WINDOW=390x844` starts with a window of that size.

`scripts/test-zoom.mjs` goes through every view, menu and dialog in a window of 1280 by 1024 at 400 % and one of 1280 by 800 at 200 %, also with the text spacing of wcag 1.4.12. it names what is cut, covered or out of reach.

`python3 scripts/test-screen-reader.py` opens a file in webkit and works the page through the accessibility bus of linux, as a screen reader does. it runs on a display and a bus of its own. with `--orca` the screen reader itself runs beside it without a voice, and what it says is checked and printed. it needs `broadwayd`, `dbus-run-session`, webkitgtk 4.1, the python bindings of gtk 3 and at-spi, and the fixture variables of the workbench suite.

`python3 scripts/test-readers.py orca` and `python scripts/test-readers.py nvda` go through the offline build in `dist` with nothing but the keyboard, while orca or nvda runs in the browser of `RZWEB_BROWSER` and `RZWEB_BROWSER_BIN`. what the reader says after each key is printed. orca needs `xdotool`, `openbox` and a display and bus of its own, nvda the path of its portable copy in `NVDA`. the job `readers` in `.github/workflows/suites.yml` shows both. [what works with which reader](docs/support.md#screen-readers).

### installed app

chrome, edge and other chromium browsers can install the page. it then has a window and an icon of its own, stands under **Open with** for programs, libraries and `.rzwebprj` files, and every file opens in its own window. on android it is in the share menu. safari puts it on the home screen or into the dock (macos 14). nothing in the app needs this. only the offline build also starts without its server.

### Projects and navigation

- **Project storage** counts each original once and reports revision payload sizes, including archived projects. Removing older automatic revisions keeps the current head, original and manual snapshots. Export important work first. A project keeps ten autosaves and the last analysis before the first change. Settings changes that number and can limit the size of all projects together. **Go back to an earlier RzWeb** exports the library in the format that older releases read.
- In raw mode, choose **Split mapping** to set separate virtual addresses for up to 4,096 regions. The first starts at file offset zero. File offsets must increase, and neither file ranges nor virtual ranges may overlap. An **Overlay**, such as a memory bank, may do both, and the last one in the list is on top. Gaps stay unmapped. Enter decimal numbers or prefixed hexadecimal values such as `0x4000`. **Use mapping from** takes the processor of a saved project and the regions as they are mapped there now.
- where several ranges of the file lie at one address, the footer names the one on top and switches to another. Explorer, **Mapped ranges**, maps one more range or removes one. each change is a revision.

- Before a file opens, the form shows what Rizin makes of it: format, processor, base address, entry point, mapped range and the types, calling conventions and decompilers there are. Choose another base, processor or raw mapping there. **Open in another way** in the library does the same with the file of a saved project. From an open project it also takes along the comments, bookmarks, highlights and function names that you set, to the same place in the file. Each project keeps its analysis depth. Settings has the one for new files.
- Private workspaces keep files, terminal history, scripts and bookmarks in memory. Close the workspace to discard them. App preferences and runtime caches remain. Explicit downloads persist. Only run trusted scripts.
- There is no limit for the size of a file. Above 100 MiB it is read in pieces and never held in memory. To save it, the browser needs as much free storage as the file has bytes. A private window of Safari saves no file of that size, it opens there without saving. The form says how much is missing before it reads the file, and can open it without saving. Later snapshots hold only the changed blocks. A private workspace reads such a file from the disk, so leave it there until you close the workspace. Searches, strings and comparisons say how far they are and can be stopped.
- **Project history** has room for notes about the whole project. They are saved as you type, and forks and project files take them along. Comments belong to one address.
- The library lists every project with a strip of what its file holds, and sorts by name, format, functions, size or the last opening. Search it by name, format, file hash, notes or tags (`#tag`). Export matches includes every filtered project, current revisions only. Files up to 100 MiB may have 1 GiB together, larger ones go in without a limit. **Open project** accepts the ZIP, adds what is missing and skips projects that are already there. Files without a saved revision export as binaries. `projects.json` lists every project, including damaged ones that could not be exported.
- The address field and the palette take the same text: a virtual address in decimal or with `0x`, the name of a function, flag or symbol, one of them plus or minus a number, or `file:` and an offset in the file. A name that several symbols share opens the search. The palette also finds strings, imports, exports, sections and bookmarks.
- The page, the terminal and the engine stand at one address. A project opens where it was left. Back and forward follow each tab's history and return to the view, the row, the byte in Hex and the filter of a table. The footer names the file, the section, the function or the closest flag, and the distance from there. Each part leads to its start.
- In Disasm, use **Linear from selection** to read 64 rows from any address, then **Previous 64** or **Next 64**. Strings and ranges marked as data have a row of their own. A label opens Flags and a reference opens its address.
- The arrows beside the instructions are the jumps of the function. A dashed one has a condition, a thick one goes back, and those of the current row stand out. `Shift`+click, `Shift`+arrow keys or a drag select several rows. `Ctrl`/`Cmd`+`C` copies them with their addresses, and the menu also copies their bytes, hex or text, or the instructions alone.
- **Inspect selection** describes the selected instruction and its function: the registers and the memory it reads and changes, and how far it moves the stack pointer. It says so where Rizin has no model of an instruction. The types in the signature and in the variable table open their records.
- **Inspect selection** > **Evaluate** runs the code from the selected address, up to 256 instructions, on the machine that Rizin emulates. Give it registers such as `rdi = 0x70000` and memory such as `0x70000 = 68 69 00`. Everything else starts at zero, and the code gets a stack of its own. The answer lists what each step changed and why the run ended. The code runs in a copy, so the file and the project stay as they are. x86 (32 and 64 bits), arm, mips, ppc, msp430 and 6502 code can run.
  - A run stops before an instruction that Rizin has no model of. On x86 these are, for example, `sete` and its relatives, `cdqe`, `cqo`, `bt`, `bswap`, `popcnt`, `cmpxchg`, sse moves and system calls.
  - For x86, Rizin's results were compared with those of a processor. A run also stops where they differ: at `leave`, `idiv`, `cbw`, `rcl`, `rcr`, `pushf` and x87 code, at a `div` of large numbers, at a write to the lowest bits of `r8` to `r15`, at `or`, `adc`, `sbb` and `push` with a short negative number, and at some forms of `lea`, `cmov` and `shl`.
- Enter a decimal or hexadecimal virtual address in the search field. **Tools**, **Inspect mapped bytes** opens the memory at the current address. Page through bytes, follow instruction targets and bookmark exact addresses. **Bytes from here** sets how many of them to copy or save, up to 1 MiB. For a file-backed mapping, choose its file offset to open Hex.
- To edit in Hex, unlock editing and type hex digits over the bytes, or text over the text column. Pasted hex digits become bytes, anything else is written as UTF-8. The menu at the end of its tools fills a range, inserts and removes bytes, and undoes each of it. What follows an inserted or removed byte moves, headers and annotations stay in place, and up to 100 MiB can move at once.
- To change the length at the end of the file, choose **Resize** in the same menu. Enter the new length in bytes and a two-digit hex fill byte for growth. A resize cannot cut through a configured raw region.
- In Hex, drag over bytes or Shift-click a second one to select a range. On a touch screen, rest a finger on a byte and move the two handles. Copy the range as hex or text, or save it. **Code at** in the status line leads to the address where the byte is mapped. The inspector shows the bytes at the cursor as numbers, times and text. Enter on one of them changes it in the file. Functions, strings, sections and bookmarks are named beside the row where they start.
- Search for patterns like `7? 45 4c 46`. Offsets, alignment and comparisons use physical bytes. Changes compares original bytes, revisions and other saved projects in pages of 1,000 ranges with 16-byte previews, and **Export all bytes** writes every range in full. Saved projects keep undo and redo through reopen and fork, up to 256 operations and 8 MiB. Project exports include both. An edit larger than the budget clears history. **Reset to original** puts the bytes of the file back in one step. **Discard changes** takes the whole project back to its last snapshot, or to the analysis before the first change, and leaves the current state in the history.
- **Search workspace** finds names, strings, references and instructions, the bytes of the file, or memory as Rizin maps it. Mapped bytes also take a regular expression, such as `https?://\S+`. A result that covers only a part says so, and **Search the rest** goes on from there.
- Choose a second pane to keep Hex, Terminal, Graph, Disassembly, the function listing or a comparison alongside the main view. The listing marks the line of the selected instruction, and a line address selects its instruction. `Ctrl`/`Cmd`+click on an address opens it in the second pane, which then has a place and a history of its own until **Follow address**. **Pin cursor** holds Hex the same way.
- **Compare analysis** lists what differs from a saved revision or from another project. The lines above the table say how both sides were read. They warn about another processor, base address, analysis depth or engine build, and name what was not compared. **Compare with…** puts any two functions side by side, also when several share a name.
- A table exports the rows you see, filtered and sorted, as JSON, CSV or Markdown. The file says where they come from: SHA-256 and size of the binary, saved revision, analysis depth, changed settings, target and engine build. For a CSV that is a second file. A text that a spreadsheet would take for a formula has a `'` before it in a CSV, also behind a `;`, a tab or a line break inside a text, but not in what you copy. Comparisons leave out the texts of comments, and the bytes of instructions unless you tick **Include bytes**.
- **Findings report** in the Explorer lists your comments, bookmarks and the functions you named, with the instruction, function, section and file offset of each address. Its exports also hold the notes of the project and, if you tick it, the last comparison of the tab.
- The function list keeps its width. **Reset layout**, in the palette and in Settings, shows it again beside a single pane, in the first sizes. **Reset preferences** in Settings returns the theme and the other choices there to their defaults. Projects and the switches of extensions stay as they are.
- On a touch screen the terminal has buttons for `Tab`, the arrow keys and `Ctrl-C`. In a contrast theme of the system, selections use its highlight colors. A listing in a narrow window or pane leaves out the bytes, then the arrows, then the comments that do not fit. **View** > **Columns of the listing** hides addresses and bytes everywhere.
- The function listing shows the lines of a decompiler, or Rizin's pseudo-disassembly. `Ctrl`/`Cmd`+`F` finds text in it. Names, labels and addresses in its lines lead to their places.
- Right-click a row for its menu, press the menu key, or hold the row on a touch screen. It follows the instruction, lists its references, comments, renames, highlights, bookmarks and copies it. `;` writes a comment next to the instruction. A highlight colors the row and its block in the graph. **Decode overrides** marks bytes as data, text, a table of numbers or a record with a format such as `x4d2 id count`.
- Strings lists text from four characters on, in the encodings that Rizin recognizes. Choose another length or encoding there and press **Read again**. Rizin also reads code and tables as text: Strings and the string tables of Explorer hold such rows back, say how many, and list them with **Show**. The terminal lists every row.
- In Flags, **Edit** changes the address, size, original name, comment or space of one flag. Other flags at its address stay as they are.
- Imports lists the stub of each name and the relocation that fills in its address. Click either one to follow it.
- Explorer lists the files that belong to a project, such as libraries, sources and a debug file. a debug file must be of the very same build: an ELF file with the build ID or debug link of the program, a PDB with its GUID and age, or the file in `Contents/Resources/DWARF` of a `.dSYM` folder with its UUID. source lines are there at once, names and types after **Analyze again with this debug file**. Rizin reads no lines from a PDB. the only limit is the memory: a file of 25 MB with 1.5 million source lines took 19 seconds, and Rizin ran out of its 4 GiB with 5.9 million. a project stays as it was then. **Find debug file** looks for the file on a symbol server, by the build ID of an ELF file or by the PDB name with GUID and age: it shows which address gets what, asks only when you press **Look up**, and tells the size before the download. the usual server for ELF files, `debuginfod.elfutils.org`, answers web pages. those of Microsoft and Debian do not: for them there is a link, or the tool `find_debug_file` of the [local server](mcp/README.md). project files name attached files with their SHA-256 and carry their bytes when you ask for it in **Project history**.
- a signature file (`.sig`, `.pat`) or a pack of them, added in the same place, names the functions with the same code, for libraries that the signatures of the engine do not know: **Apply signatures** lists each match. a pack says its license and the release of Rizin it is for, and one with changed files is refused. nothing is downloaded.
- an svd file (`.svd`), which the makers of microcontrollers publish, describes their registers: **Load registers** names each address, so the listing shows `RCC.CR` where the code uses it. one undo takes the names back.
- **Read as a format** under Tools reads a file header or another record at an address, with the descriptions of Rizin or a format file (`pfn` lines) that you added.
- **Checksums** in the menu of the hex view covers the selection or the whole file. `=` in the search field calculates (`=main+0x10*4`), assembles (`=mov eax, 1`) and disassembles (`=90c3`).
- **Source lines** in Disasm puts file and line above the first instruction of each line. click one for its text. **Attach source folder** finds the files by the end of their paths and asks when several fit. only files that you choose are read.
- in Explorer, **Libraries**, link a library to the saved project of its file. Imports then opens the function there.
- Drag a graph to move it. The wheel or a pinch zooms at the pointer, `+` and `-` at the selected block, and `0` fits the graph into the view. The arrow keys go through the lines of a block, along its edges and to the blocks beside it, and `Home` leads to the entry. Double-click a line or press `Enter` to follow its jump or call. Hold `Ctrl`/`Cmd` to open it in the second pane.
- In the graph, **Map** shows all of it and which part is on screen. Click or drag there to go to another part, or focus the map and use the arrow keys.
- The component, the filter and the path you choose apply to the diagram, its map and both exports. **List and paths** shows the incoming and outgoing edges of each node. Select a start and a destination there, or **Path from here** in the menu of a block, to find a shortest directed path. **More** has the paths you looked for before as **Recent graph paths**. Clear **Block text** there to see the shape of a large function.
- A diagram holds the 3,000 blocks nearest to the current address and says how many are missing. The list and the JSON export have every block.
- In the call graph, choose callers, callees or both. Click a function to select it, then open it, expand its neighbors or center the graph on it. The graph stays as it is while you visit its functions.

### online server

everything works without it, and nothing goes there unless you send it. a build without an address in `online.json` shows none of this. [what the server does and stores](docs/server.md)

- **Analyze on the online server** in the Analysis menu is for phones and slow computers. the program goes there without its name, the result comes back into the open project, and the server deletes both.
- **Share a link** in the File menu makes a link to the names, comments, types, notes and the analysis, never to the program. it is encrypted in the browser, and the key is only in the link. it ends after 1, 7 or 30 days. whoever opens it needs the same file. a project with byte edits can not be shared this way.
- **Send to the online server** in the File menu puts the project where ai apps that speak mcp can work on it. it needs a key that the page makes for you. nobody can replace a lost key.
- **Settings**, Online server lists the files and links and deletes them, one by one or all at once.

### Recover an older project

On the home page, expand **Project storage**. Under **Recover legacy files**, enter a name and select **Recover**. The original file must be present and match the stored size and hash. Recovery leaves the cache intact. Repeating the same recovery returns the existing saved project. A recovered checkpoint starts with unknown analysis progress.

### Test tab lifetimes

With the offline build in place, run `RZWEB_TAB_CYCLES=50 npm run test:offline`. This uses a temporary profile and the same browser selection as the offline smoke test. The probe injects one failed worker initialization, retries, opens a private file, and cycles through a second tab. It checks keyboard switching, the number of workers and outstanding requests on shutdown. It reports the first successful open after retry, then median, 95th percentile and maximum open, switch and close times in milliseconds. On Linux with Python `psutil`, the harness samples proportional set size across the browser process tree every five cycles and after the final close. This includes browser caches and the active tab.

### options of rizin

the form that opens a file has the line "Rizin options". it takes what you would type after `rizin`, without the file name, and the other choices of the form follow it. the server takes the same line as `options` of `context_create`. a project keeps the options that change how the file is loaded and opens with them again, also from a project file. a file opens as in rizin 0.10, compared for each option in `mcp/test/start-options.test.mjs` and in `test-start.cjs` of rzwasi.

| option | here |
| --- | --- |
| `-a -b -E -k -m -s -B` | processor, bits, byte order, system, address, seek and base |
| `-n`, `-nn` | raw bytes, and raw bytes with the header described |
| `-F -e -f -M -u -x -X -z` | as in rizin |
| `-A`, `-AA` | the second and the third analysis stage |
| `-I`, `-i`, `-c` | saved scripts of the Scripts view, or files for the server, and commands. `-I` runs before the file is loaded, `-i` and `-c` after the analysis in the terminal. on the server they need the right for raw commands |
| `-q`, `-2` | a failed `-i` script ends the rest, and messages of `-i` and `-c` are hidden |
| `-w` | opens for writing. on the server it needs the right to write |
| `-N` | leaves out the start script of **Settings, Storage**, which does what `~/.rizinrc` does. the server has none and reads no settings file |
| `-0 -1 -NN -T -qq` | nothing here depends on them |
| `-p` | import the project file instead |
| `-h -v -V -H -L --cmd-catalog -e q` | only print something. the message names the command that shows it |
| `-d -D -r -R`, a process id | nothing is run here, so there is nothing to debug. use emulation (`ae`) |
| `-C -=` | no connection to other computers |
| `-l` | [plugins of your own](#plugins-of-your-own) load with `L`, or with each file from the settings |
| `=` | choose a file with zeroes |

rizin goes on with its defaults after an unknown processor, size, loader, setting, address or name. here the file is not opened, and the message has the option.

### Open a file from an archive, a package or an image

Pick the outer file on the home page. The files inside are listed with their path, size and kind, programs first. Type to find one, click it to open it, or tick several to open each in a tab of its own. **Options** shows how a file is read before it opens. A file in a file is entered the same way, up to eight levels deep. Each opened file becomes a standalone project that remembers the outer file and the path inside. Exports contain only its bytes.

ZIP with APK, IPA and JAR, tar, cpio, RPM, Debian packages, static libraries, universal Mach-O, ISO 9660, 7z, CAB, SquashFS, Android boot and sparse images, U-Boot images, UF2 and DFU are read, and so are gzip, bzip2, xz, LZMA, zstd, LZ4 and `.Z`. **Help > Formats and processors** lists everything. An encrypted file is named as encrypted and stays closed. PPMd, LZO and AES are not read.

Bytes that are none of these open as raw bytes. **Look for files inside** finds programs and archives anywhere in them, such as the parts of a flash image. Intel HEX, S-record and TI-TXT open at the addresses that they name, and **Save as** writes an edited one in its own form again.
