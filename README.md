<p align="center"><img src="public/icon-192.png" alt="" width="96" height="96"></p>
<h1 align="center">RzWeb</h1>

<p align="center">A reverse engineering workbench in your browser, built on <a href="https://rizin.re">Rizin</a> 0.10.0 and WebAssembly.</p>

<p align="center">
  <b><a href="https://rizin.pages.dev">Open RzWeb</a></b> ·
  <a href="docs/guide.md">Guide</a> ·
  <a href="#use-it-from-an-ai-client">MCP server</a> ·
  <a href="CHANGELOG.md">Changes</a>
</p>

<p align="center">
  <a href="https://telegram.dog/rizinweb"><img src="https://img.shields.io/badge/Telegram-Join%20the%20community-2CA5E0?style=flat-square&logo=telegram&logoColor=white" alt="Telegram community"></a>
  <a href="https://trendshift.io/repositories/20765"><img src="https://trendshift.io/api/badge/trendshift/repositories/20765/daily?language=TypeScript" alt="RzWeb on Trendshift" height="40"></a>
</p>

![A function as a graph, with Ghidra's decompiled code beside it](public/Workbench.png)

Drop in a program and read it: disassembly, decompiled code, graphs, strings and a full Rizin terminal. There is nothing to install and no account to make. No file at hand? Press **Try a sample** on the start page.

## What you can do

| | |
| --- | --- |
| **Read code** | Disassembly with jump arrows, control flow graphs, call graphs and cross-references. Open a second view beside the first. |
| **Decompile** | Ghidra answers first, then jsdec. Pick RetDec for x86, ARM, MIPS and PowerPC. |
| **Search** | Find names, strings, references, instructions and byte patterns such as `7? 45 4c 46`, or run a regular expression over mapped memory. |
| **Edit** | Rename, comment, set types and prototypes, import C headers, patch bytes in the hex view, with undo and saved versions. |
| **Compare** | See what changed between two programs, or between two saved versions of a project. |
| **Run a piece of code** | Give registers and memory your own values and step through up to 256 instructions in emulation. |
| **Recognize** | Name library functions by signature, recover names and types of Go programs, search with YARA rules, load debug files and microcontroller registers (SVD). |
| **Script** | Run Rizin commands or JavaScript, write [extensions](docs/scripts.md#extensions), load [your own plugins](docs/scripts.md#your-own-plugins) in C or C++. |
| **Ask** | An assistant works with your own API key or a model on your computer. It shows each change and waits for **Apply**. |
| **Pick up later** | Projects save themselves in the browser with a history. Export one as a file, with or without the program. |

The terminal is Rizin's own: <!-- commands -->Of 2,179 Rizin commands, 1,905 work, 6 need a step that the answer names and 268 cannot run in a browser and say what to use instead. 73 forms of the syntax work.<!-- /commands --> The [command list](docs/commands.md) has an example of each.

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="public/Graph.png" alt="Control flow graph"><br><b>Control flow graph</b></td>
    <td width="50%"><img src="public/Decompiler.png" alt="Decompiler view"><br><b>Decompiler view</b></td>
  </tr>
  <tr>
    <td><img src="public/Terminal.png" alt="Terminal"><br><b>Terminal</b></td>
    <td><img src="public/HexDump.png" alt="Hex editor"><br><b>Hex editor</b></td>
  </tr>
  <tr>
    <td><img src="public/Xrefs.png" alt="Cross-references"><br><b>Cross-references</b></td>
    <td><img src="public/Strings.png" alt="Strings"><br><b>Strings</b></td>
  </tr>
</table>

<details><summary>More views</summary>

<table>
  <tr>
    <td width="50%"><img src="public/Homepage.png" alt="Start page"><br><b>Start page</b></td>
    <td width="50%"><img src="public/BinInfo.png" alt="Binary info"><br><b>Binary info</b></td>
  </tr>
  <tr>
    <td><img src="public/Imports.png" alt="Imports"><br><b>Imports</b></td>
    <td><img src="public/Exports.png" alt="Exports"><br><b>Exports</b></td>
  </tr>
  <tr>
    <td><img src="public/Sections.png" alt="Sections"><br><b>Sections</b></td>
    <td><img src="public/Disassembly.png" alt="Disassembly"><br><b>Disassembly</b></td>
  </tr>
</table>
</details>

## What it opens

| | |
| --- | --- |
| **Programs** | 64 file formats, among them ELF, PE, Mach-O, DEX, WebAssembly, Java classes and console ROMs |
| **Processors** | 69, among them x86, ARM, MIPS, PowerPC, RISC-V, SPARC, AVR, MSP430 and Xtensa |
| **Archives and images** | ZIP, APK, IPA, tar, 7z, CAB, RPM, Debian packages, ISO 9660, SquashFS, U-Boot and Android boot images. Pick a file inside and open it |
| **Raw data** | Any bytes, once you choose processor and base address. Intel HEX, S-record and TI-TXT open at their own addresses |
| **Size** | No fixed limit. Files above 100 MiB are read in pieces |
| **Browsers** | Chrome, Edge, Opera and Samsung Internet from 87, Firefox from 78, Safari from 14.1 (iOS 14.5). Phones and tablets work too |

A web page cannot attach to a running process, so there is no live debugging. [What is tested](docs/support.md) lists every browser, format and processor.

## Privacy

Your files stay in the browser unless you send them. The assistant sends your question and what its tools read to the provider you chose, and only after you ask it something.

## Quick start

**Online.** Open [rizin.pages.dev](https://rizin.pages.dev) and drop a file on the page.

**On your computer.** You need Node 20.19+ or 22.12+.

```bash
git clone https://github.com/IndAlok/rzweb
cd rzweb
npm install
npm run dev
```

Open http://localhost:3000. The page loads the engine from the web.

**Without a connection.** The offline build carries the engine with it. [Build the engine](docs/development.md#build-everything) first, then:

```bash
RZWEB_WASM_DIR="$(realpath ../rzwasi/dist)" npm run build:offline
npm run preview
```

Open http://localhost:4173. Once it has installed itself, it also starts while the server is down. The [guide](docs/guide.md) covers putting RzWeb on a site of your own.

## Use it from an AI client

The [local MCP server](mcp/README.md) gives Claude Desktop, Cursor, VS Code and other MCP clients the same engine and tools. It can also [work on the file in your browser tab](mcp/README.md#a-file-in-a-browser-tab).

```bash
cd mcp && npm install && npm run engine
```

```json
{
  "mcpServers": {
    "rzweb": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/rzweb/mcp/dist/index.js"]
    }
  }
}
```

Edits and raw Rizin commands stay off until you allow them. What the tools return goes to your client, and a client with a hosted model passes it on.

## Documentation

| Page | What is in it |
| --- | --- |
| [Guide](docs/guide.md) | Tips, offline use, hosting your own copy, error messages |
| [Scripts, extensions and plugins](docs/scripts.md) | The JavaScript calls, with an example of each |
| [Commands](docs/commands.md) | Which Rizin commands work here |
| [What is tested](docs/support.md) | Browsers, screen readers, formats, processors, speed |
| [Local MCP server](mcp/README.md) | Setup, options, all tools |
| [Online server](docs/server.md) | Run a server for MCP clients on the web, analysis for slow devices and shared links |
| [Development](docs/development.md) | Build everything, run the tests, change the interface |

Want to help? Start with [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems as [SECURITY.md](SECURITY.md) describes.

## Featured in

[The Hacker News weekly recap](https://thehackernews.com/2026/01/weekly-recap-firewall-flaws-ai-built.html#-cybersecurity-tools), January 2026, and [Programmer Weekly 284](https://www.programmerweekly.com/p/programmer-weekly-issue-284-january-22-2026), 22 January 2026.

## Supported by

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

This project is tested with BrowserStack. Built by [IndAlok](https://github.com/IndAlok) on [Rizin](https://rizin.re), compiled to WebAssembly in [rzwasi](https://github.com/IndAlok/rzwasi).

## License

RzWeb is free software under [LGPL-3.0-only](COPYING.LESSER), which builds on the [GPL-3.0](COPYING). The parts it ships with keep their own licenses:

| Part | License |
| --- | --- |
| Page, local server, online server | LGPL-3.0-only |
| Engine: Rizin with its plugins | GPL-3.0-only as a whole. Rizin itself is mostly LGPL-3.0, some built-in parts are GPL |
| `keystone.wasm`, a separate program | GPL-2.0-only with Keystone's exception for free software |
| Ghidra's decompiler, OpenSSL | Apache-2.0 |
| jsdec, RetDec, GoReSym, YARA and the npm packages | MIT, BSD, NCSA, ISC, 0BSD |
| Fonts | [JetBrains Mono](src/assets/fonts/jetbrains-mono-license.txt) and [National Park](src/assets/fonts/national-park-license.txt), OFL-1.1 |

Every build carries the full texts in `licenses.txt` and the engine's `LICENSES.txt`. **Settings** links to both. The engine's complete source and build scripts are in [rzwasi](https://github.com/IndAlok/rzwasi), at the commit that [engine.json](engine.json) names.
