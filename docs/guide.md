# Guide

Tips for daily use, then how to work offline and how to host your own copy. If something fails, look at [the messages](#when-something-fails) first.

## Getting around

| To | Do this |
| --- | --- |
| Go to a place | Type an address, a name, `main+0x10` or `file:0x200` into the address field |
| Find a command | Press `Ctrl`/`Cmd`+`K` and type `?rename` |
| Switch views | `Alt`+`1` to `9`. `Alt`+`Left` and `Alt`+`Right` go back and forward |
| Act on a row | Right-click it, press the menu key, or hold it on a touch screen |
| Comment an instruction | Press `;` |
| Read two places at once | `Ctrl`/`Cmd`+click an address to open it in the second pane |
| Calculate, assemble, disassemble | Type `=main+0x10*4`, `=mov eax, 1` or `=90c3` into the address field |
| Run a few instructions | **Inspect selection**, then **Evaluate**. The code runs in a copy, so your project stays as it is |

## Opening files

For an archive, a package or a firmware image the form lists the files inside. You can go up to eight levels deep. Encrypted files stay closed. In unknown data, **Look for files inside** finds programs and archives.

**Options** in the form sets processor, base address and raw mapping. **Rizin options** there takes what you would type after `rizin`, such as `-A -e bin.strings=false`. Options that start a debugger or connect to another computer (`-d`, `-D`, `-C`) do not work in a browser, and the form says so. **Open in another way** in the library opens a saved project again with other choices.

A debug file must come from the same build as the program. Attach it in the Explorer, or let **Find debug file** ask a symbol server. `debuginfod.elfutils.org` answers web pages. For Microsoft's server, use `find_debug_file` of the [local server](../mcp/README.md).

## Projects

Each file you open becomes a project in the library. It saves itself and keeps ten automatic versions, plus every snapshot you make. You can change the number in **Settings**.

- **Save project** downloads a `.rzwebprj` with the program, your work and a checksum. **Export without file** leaves the program out. Whoever opens that needs the same file.
- Browsers can delete stored data. Export work you cannot lose.
- **Private workspace** keeps everything in memory and drops it when you close it.
- A file above 100 MiB needs as much free browser storage as its own size, or you open it without saving.
- **Project history**, **Discard changes** and the undo in each view take you back.
- An older RzWeb cannot read new projects. **Project storage**, **Go back to an earlier RzWeb** exports them in its format.

## Working offline

An offline build installs itself on the first visit. **Settings**, Storage says when it is ready. It needs about 40 MB of browser storage, and as much again for an update.

The function signatures (50 MB for all formats) and the larger tools load at first use and stay from then on: 3.6 MB for Ghidra, 2.8 MB for jsdec, 22 MB for RetDec with up to 47 MB more for Windows programs, 2.9 MB for YARA, 4.4 MB for Keystone, 6.8 MB for Go programs. Use what you need once while you are connected.

An update waits until you close every RzWeb tab. If a new version does not start, open `/offline-recovery.html` on the same address and choose the previous one. Your projects stay.

## Host your own copy

```bash
npm install
npm run build
```

Serve `dist/` over HTTPS with the headers in `public/_headers` and a fallback to `index.html`. For a folder instead of the root, add `-- --base=/tools/rzweb/` to the build. To serve a copy without any outside connection, publish the [offline build](../README.md#quick-start) the same way.

Compare what you published with the build:

```bash
node scripts/check-site.mjs https://example.org/ dist
```

### The engine

`engine.json` names one engine by its digest, and the page refuses any other bytes. The build takes that engine from the host in the same file.

- To use an engine from another host, set `VITE_WASM_BASE_URL` and `VITE_RIZIN_MANIFEST_SHA256`.
- For local work, `RZWEB_UNPINNED_ENGINE=1 npm run build` takes what the host serves without checking it.
- Once a week the workflow `Newest engine` tests a newer Rizin and updates `engine.json` when every suite passes. Disable it in your fork to stay with one engine.

### Going back to an earlier build

Publish the `dist/` of the earlier build and keep its hashed files in `assets/`. If you go from an offline build to one without offline use, publish `scripts/remove-offline.js` as `offline.js` too. Without it, visitors with an offline copy never see the change.

### Content policy

The page brings a policy that lets scripts come only from the site itself. If your site should close connections as well, it needs at least these lines, here for a `_headers` file:

```text
/*
  Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval' 'sha256-wPK9vsalHRPjxI6kCBl1fbgK62OwCrcksoNgW9iO4LY='; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' blob:; frame-src 'self'; child-src 'self' blob: data:; worker-src 'self' blob: data:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'
/assets/rizin.worker-*
  ! Content-Security-Policy
  Content-Security-Policy: default-src 'self'; script-src 'self' blob: 'wasm-unsafe-eval' 'unsafe-eval'; connect-src 'self' blob:; object-src 'none'
```

Add to `connect-src` of the first policy what your visitors use:

| Feature | Address |
| --- | --- |
| Assistant | Your provider, for example `https://openrouter.ai` |
| **Find debug file** | `https://debuginfod.elfutils.org` |
| [AI client on a tab](../mcp/README.md#a-file-in-a-browser-tab) | `http://127.0.0.1:*`, or the `wss://` address of your [relay](relay.md) |
| [Online server](server.md) | The address in `online.json` |

JavaScript scripts need `'unsafe-eval'` in the second policy. Rizin scripts run without it.

## When something fails

| message | cause and what to do |
| --- | --- |
| `This browser is too old for RzWeb:` | The message names the oldest versions that work. On an iPhone or iPad, every browser depends on the version of iOS. |
| `RzWeb needs WebAssembly, which is turned off` | Allow WebAssembly for this site, for example outside of Lockdown Mode. |
| `Rizin could not be loaded.` | The end of the message says why. Reload once, then look [behind a proxy](#behind-a-proxy). |
| `Rizin did not start in time` | Nothing arrived for 90 seconds. Reload on a better connection or use an [offline build](#working-offline). |
| `Rizin can use 2 GiB of memory in a browser` | Open the file with less analysis, analyze single functions, and close other files. |
| `Rizin used all of its` | The engine ran out of memory. Reopen the last saved version and analyze less at once. |
| ` is still running. Press Ctrl+C again to restart the engine.` | The command does not look for a stop, or the site lacks the headers in `public/_headers`. The restart opens the last save. |
| `This browser saves nothing for this site.` | You are in a private window, or a setting blocks site data. Export the project before you close the page. |
| `There is no room left in this browser.` | Free space under **Project storage** on the start page. Saved work stays. |
| `An older RzWeb window still uses this storage.` | Close the other windows of this site and retry. |
| `A newer RzWeb has opened this storage.` | This window is from before an update. Reload it. |
| `This project was saved by a newer version of RzWeb.` | Update the page, or export the project as v1 where you saved it. |
| `Project checksum mismatch.` | The project file is damaged. Use another copy, or an older version in **Project history**. |
| `Incompatible Rizin session ABI.` | Engine and page do not fit. Build both from the same release, or leave `VITE_WASM_BASE_URL` unset. |
| `Runtime manifest mismatch.` | The host serves another engine than the page expects. On one network only, a proxy changes the files. |
| `engine.json names no engine.` | Enter the digest of an engine, or set `RZWEB_UNPINNED_ENGINE=1` for local work. |
| `Runtime does not match the manifest` | The files in `RZWEB_WASM_DIR` are changed or incomplete. Unpack the package again. |
| `This engine package has no LICENSES.txt.` | The package comes from an older rzwasi. Package it again. |

If `npm run dev` stops with `crypto.hash is not a function`, your Node is too old. You need 20.19+ or 22.12+.

### Behind a proxy

- The page loads its engine from the host in `engine.json`. The proxy has to let files of 34 MB through. An offline build on your own network needs no other host.
- A proxy in front of your own copy has to pass on the headers in `public/_headers`. `node scripts/check-site.mjs <address> dist` names each one that is missing.
- A proxy that opens HTTPS needs its certificate among the trusted ones of the system or of Firefox.
- `npm install` follows `HTTPS_PROXY`. The local server has [its own steps](../mcp/README.md#behind-a-proxy).
