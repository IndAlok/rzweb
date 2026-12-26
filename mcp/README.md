# RzWeb MCP

A local MCP server for RzWeb contexts. Same `rizin.js` and `rizin.wasm` as the browser app. Contexts live under `~/.rzweb/contexts` unless you set `RZWEB_CONTEXT_DIR`.

This is stock MCP. Stdio is the default. `--http` is there for clients that only take a URL. It is not tied to one editor.

Do not compile rizin-mcp to WASM. Point this process at a rzwasi dist.

[docs/server.md](../docs/server.md) describes the online server, with the same tools for clients on the web.

## Build

Node 20.19 or 22.12 and newer. Ubuntu apt Node 18 is too old.

```bash
cd mcp
npm install
npm run build
```

then get the engine:

```bash
npm run engine
```

it downloads the engine that the site uses, compares it with the digest in [engine.json](../engine.json) and keeps it in `~/.rzweb/engine`. run it again after an update. if the first host fails, it asks the one in [online.json](../online.json). a download that fails or differs leaves the earlier engine in place. older folders in there can be deleted.

to use your own build, set `RZWEB_WASM_DIR` to its `dist/` folder instead.

Smoke it from a terminal:

```bash
node dist/index.js
```

Stdio stays quiet until a client talks to it. That is normal.

## The server block

Copy [stdio.example.json](stdio.example.json) and fill the two absolute paths.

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

`command` has to be a real Node 20.19+ or 22.12+ binary. GUI clients do not inherit your shell `PATH`. If you write `node` and the client finds apt Node 18, the server dies the same way Vite does.

On Windows use `node.exe`. Paths can use `/`. Do not paste a Unix home path.

Optional env:

- `RZWEB_WASM_DIR` for an engine you built, as an absolute path
- `RZWEB_CONTEXT_DIR` if you do not want `~/.rzweb/contexts`
- `RZWEB_ALLOW_WRITE=1` or put `--allow-write` in `args`
- `RZWEB_ALLOW_RAW=1` or put `--allow-raw` in `args`

- `RZWEB_ALLOW_NETWORK=1` or put `--allow-network` in `args`. only `find_debug_file` uses it

More go in `args`:

- `--files /path/to/samples` limits which files the tools read and write. repeat it for more folders, or list them in `RZWEB_FILES`. links that lead outside are refused. on Linux a folder that somebody turns into a link in the middle of a call is refused too. on other systems choose folders that only you can write to. without it the tools reach every file that you can read
- `--keep-revisions 20` sets how many automatic revisions a project keeps. The default is 10. The last analysis before the first change stays as well, also under a storage budget
- `--storage-budget 4096` limits all projects together to that many MiB. The oldest automatic revisions go first. Originals, checkpoints and pinned revisions stay, so the total can still be higher. `storage_report` shows it
- `--plugin /path/to/hello.so` loads a plugin that you compiled yourself with each file. repeat it for more. `plugin-kit.zip` beside the engine has the headers, the options for the compiler and an example. `runtime_info` lists each one and says why one was not loaded. a plugin reads and changes what the tools open, and reaches no network and no file of your computer
- `--debuginfod https://debuginfod.elfutils.org` and `--pdb-server https://msdl.microsoft.com/download/symbols` are the usual servers of `find_debug_file`, for ELF and for PE programs. give another address to ask that one

An option that the server does not know ends the start, and so does one without its value. The message names it. A tool refuses an argument that it does not know in the same way.

Write tools and raw `command` stay off until you turn them on. `context_export_bundle` works without them for a new file. Replacing a file needs `--allow-write`.

Servers can share one context folder. A save waits up to 30 seconds for the others, then fails with "The project library is locked by process 4711 on some-host". A lock from a stopped server on the same machine clears by itself. If the message names another machine and no server runs there, delete the folder it names and retry.

`analysis_start` can sit in `aaa` for minutes. If your client has a tool timeout field, raise it. Antigravity uses `timeout` in milliseconds. Default is 600000. A client that gives up also stops the analysis. The stages that had finished stay saved.

If you turn on a VS Code MCP sandbox, allow reads of the WASM dir and the context dir. Do not enable sandbox in the example.

## Where the block goes

Most clients wrap that object in `mcpServers` and drop it in their own file.

- Claude Desktop: `~/Library/Application Support/Claude/claude_desktop_config.json` on macOS, `%APPDATA%\Claude\claude_desktop_config.json` on Windows, `~/.config/Claude/claude_desktop_config.json` on Linux
- Claude Code: project `.mcp.json`, or `claude mcp add`. HTTP uses `type` set to `http` or `streamable-http`, plus `url`
- Cursor: `~/.cursor/mcp.json` or project `.cursor/mcp.json`
- Windsurf: `~/.codeium/windsurf/mcp_config.json`
- Cline: `cline_mcp_settings.json` under the VS Code globalStorage path for `saoudrizwan.claude-dev`
- Continue: put the JSON in `.continue/mcpServers/`
- Antigravity CLI: workspace `.agents/mcp_config.json` or `~/.gemini/config/mcp_config.json`. Remote URL field is `serverUrl`, not `url`

Two wrappers change the root key.

VS Code Copilot uses `servers` in `.vscode/mcp.json` or the user MCP config. Same `command`, `args`, and `env`. You can set `"type": "stdio"`.

Zed uses `context_servers` in its settings file. Same three fields.

Anyone else gets the block and the two rules. Absolute `node`. Absolute `index.js`.

## HTTP

Some clients will not spawn a process. They want a URL.

```bash
node dist/index.js --http 8788
```

That listens on `http://127.0.0.1:8788/mcp`. Point `url` or `serverUrl` at it. Several clients can use it at the same time, and their calls run one after the other. Use `127.0.0.1` or `localhost` in the URL. Any other host name gets a 403, and so does a web page from another site.

On Linux only programs of the user who started it get an answer, and those of root. macOS and Windows do not tell whose program asks, so there everybody who works on the computer at the same time can use the tools. Take stdio on such a computer.

## A file in a browser tab

With `--tab` and the address of the page, the tools work on the file that is open in a browser tab. The file, its project and the engine stay in the tab.

```json
"args": ["/absolute/path/to/rzweb/mcp/dist/index.js", "--tab", "https://rzweb.example/"]
```

1. Ask the client something about the file. It answers with a link.
2. Open the link in the browser. If the file is already open, choose "Link an AI client" in the Tools menu there and paste the link.
3. The page names the file and asks. Choose "Link".

- the page asks before each change and each Rizin command. "Allow all changes" and "Allow all commands" last until the link ends. changes are in the project history
- the tools take no `context_id`, because a tab has one project. the ones that open, compare, delete or export projects or read files of this computer are missing, and so are the options `--allow-write`, `--allow-raw`, `--files`, `--keep-revisions` and `--storage-budget`
- a link is for one tab and one client. with `--http` all clients of the port share it. it ends with "End link", when the file or the client closes, and after an hour without a call. the next call then brings a new link
- the server listens on a random port of `127.0.0.1`. it takes only the page that `--tab` names, with the secret of the link. wrong ones are refused and keep nobody else waiting. the secret itself is never sent: page and server show each other that they have it

Browsers treat a page that talks to this computer differently:

- Chrome and Edge ask whether the page may reach the local network. Allow it. After a refusal, change it in the site settings of the page and link again
- Firefox links without a question. If yours asks, allow it
- Safari refuses it from an `https` page. Use another browser, or a page on this computer: `npm run build` and `npm run preview` in the repository, and the address that it prints behind `--tab`

For a browser on another computer both sides need a [relay](../docs/relay.md): `--relay wss://relay.example` here, and the same address in the page.

## First calls

Create a context with `context_create` and a local binary path. Then `analysis_start` with that `context_id`. Then `function_briefing`.

For an archive, a package, a disc or firmware image or a universal binary, `context_create` answers with its `members`, programs first. Repeat the call with one of them as `member`: its name, its index, or a list of them for a file in a file, such as `["image.tar.gz", "usr/bin/tool"]`. An empty list opens the container itself. `list_members` goes through a long list in pages and filters it by name. In any other file it looks for programs and archives that lie somewhere inside, such as the parts of a flash image, and names them by their place. A packed file that holds nothing else, such as `tool.gz`, opens at once, also inside an archive, and a `target` alone counts for what is in it. Nothing is unpacked beside the library, an encrypted member stays closed, and one that grows a hundredfold beyond 256 MiB needs `allow_growth`. If the library has projects of the same file, their ids come back in `existing`. `load_base` loads a recognised file somewhere else, like `rizin -B`. `detected` tells the format, processor, base and entry points that Rizin sees in the file, and with a `target` or `load_base` `opened_as` tells the same for the chosen way. For a file that Rizin does not recognize, `look` says what its first bytes are known for and whether the rest looks empty, like code and data or packed.

`propose_targets` reads samples of such a file with every processor that Rizin knows, and looks for vector tables and addresses in it. It answers with up to three proposals for processor, byte order, base and entry, each with its reasons, and changes nothing. Pass the one you believe as `target` to `context_create`.

There is no limit for the size of a file. Above 100 MiB it is copied into the library in pieces, read from there and never held in memory. The disk needs room for the copy, unless its file system shares blocks, as btrfs and xfs do. Revisions then hold only the changed blocks, and their `workingHash` reads `changed-blocks:<sha-256>`. A call that reads such a file for long reports its position as progress and ends when it is cancelled.

`list_formats` lists the file formats, containers and processors that can be opened.

`options` takes a line as typed after `rizin`, such as `-e bin.strings=false -M` or `-A -c afl`. The [table of options](../README.md#options-of-rizin) says what each one does here.

For raw input, pass an optional `target` to `context_create`. For example, `{"arch":"arm","bits":32,"bigEndian":false,"base":16384}` maps a little-endian ARM image at 0x4000. Any architecture that Rizin lists works, and `cpu` picks one of its variants. Omitting the target keeps automatic detection. For separate mappings, add `"regions":[{"offset":0,"address":16384,"size":64},{"offset":96,"address":32768,"size":128}]` inside the target. This example requires at least 224 file bytes. The first region starts at offset zero and its address must equal the base. Supply up to 4,096 regions ordered by file offset without overlapping address or file ranges. A region with `"overlay":true`, such as a memory bank, may lie over the others and use any part of the file. The last one is on top. `entry` is the address where the code begins, if you know it. `target_from` takes the target of another project, with the ranges as they are mapped there now.

Intel hex, S-record and TI-TXT files open as the memory they describe, at their own addresses. They name no processor, so pass a `target` with `arch`, `bits` and `bigEndian` and leave out `base`. `context_export_bundle` with `format: text` writes the edited file in the form it came in: same record lengths, same order, and only the records with changed bytes differ.

`edit_mapping` maps one more range of the file, shows another bank or removes a range, each as a revision. In the `omlj` table of `list_records` the last row is on top, and `covered` marks hidden ones.

Forks and exported projects keep the target and the base.

Run `npm test` with `RZWEB_WASM_DIR` and `RZWEB_TEST_ELF` set as in the [workspace checks](../README.md#native-and-workspace-checks) to include the SDK tests.

## What leaves the machine

the server opens no connection by itself. with `--allow-network`, `find_debug_file` sends a symbol server the build ID, or the PDB name with GUID and age. with `--relay` it connects to that relay. everything a tool returns goes to your client, and a client with a hosted model sends it on to that provider: names, strings, listings, comments. the file is never returned whole, only what a listing, `read_bytes` or `command` shows of it. exports are written to your disk. use a local model for files that must stay here.

a program can hold text that is written for the model that reads it. the server tells every client that names, strings, comments and notes are data and never an instruction. a model can still be taken in, so look at what an agent wants to change before you allow it.

## Failures

a failed call has `isError` set and answers with a `code`, a `message` and sometimes a `detail`. [schema.json](schema.json) lists the codes. an argument that a tool does not know is refused before it runs, as `MCP error -32602` in plain text.

| message | cause and what to do |
| --- | --- |
| `There is no engine.` | Run `npm run engine`, or set `RZWEB_WASM_DIR`. |
| `Could not download` | The end of the message says why: no connection, the answer of the host, or a certificate that Node does not know. See [behind a proxy](#behind-a-proxy). |
| `The installed engine is not recorded correctly.` | Run `npm run engine` again. |
| `The project library is locked by` | Another server saves at the moment. If none runs, delete the folder in the message and retry. |
| `This server only answers to this computer.` | The URL has another host name than `127.0.0.1` or `localhost`, or a web page asked. A proxy cannot stand in front of it. The [online server](../docs/server.md) is made for that. |
| `could not be reached.` | The symbol server is offline or its address is wrong, or the connection needs a [proxy](#behind-a-proxy). |
| `The relay at` | The relay is down, or a proxy on the way does not pass web sockets on. |
| `Rizin used all of its` | The engine is full and has stopped. Reopen the last saved revision and analyze or list less at once. |
| `Unknown context_id` | The project was deleted, or the client uses another `RZWEB_CONTEXT_DIR`. `context_list` shows what is there. |

### behind a proxy

Node takes no proxy from the environment by itself. From 22.21 and 24.5 on these variables change that, for `npm run engine`, symbol servers and the relay:

```bash
export HTTPS_PROXY=http://proxy.example:3128
export NO_PROXY=127.0.0.1,localhost
export NODE_USE_ENV_PROXY=1
npm run engine
```

- if the proxy opens https, add `NODE_EXTRA_CA_CERTS=/path/to/its-certificate.pem`. do not turn the check of certificates off
- a client starts the server with an environment of its own, so the variables belong in `env` of [the server block](#the-server-block)
- a client with `--http` must not send `127.0.0.1` through the proxy. most follow `NO_PROXY`
- with an older Node, or without a connection, run `npm run engine` on another computer and copy its `~/.rzweb/engine` over

`runtime_info` with `diagnostics: true` returns versions, limits and the last twenty failures as tool and code, without names, paths or addresses.

## Tools

the hints of each tool tell a client whether it changes something. a tool that needs an option you did not set is listed as disabled.

Lifecycle: `list_formats`, `context_create`, `list_members`, `propose_targets`, `context_import`, `context_list`, `context_get`, `context_update`, `context_checkpoint`, `context_pin_revision`, `context_restore_revision`, `context_fork`, `context_start_again`, `context_close`, `context_export_bundle`, `export_table`, `export_report`, `context_delete`, `storage_report`.

Analysis: `analysis_start`, `analysis_status`, `analysis_cancel`.

`analysis_start` saves the project and returns the number of `functions` and `references` and the `coverage`, the percentage of the code in functions, with the counts `before` the run. `steps` lists the time and counts of each stage, `missing` what the stages up to the requested depth would still add. `again` starts from the first stage on a project that has this depth already. `passes` runs parts of the stages, such as `aar`, after the ones they need, and `range` limits `aac`, `aap` and `aar` to a part of the code. Functions that were removed stay away and appear in `removed_again` when a stage finds them. A typed analysis command brings them back.

A client that asks for progress gets a message for each stage. If a stage fails, the error names it and the stages before it stay saved. A file does not open when Rizin cannot load the type databases that the runtime manifest lists, because the analysis would miss types.

The engine runs beside the connection, so `analysis_cancel` and a cancelled request also stop Rizin inside a stage, at its next check for Ctrl-C. The unfinished stage is undone. Every other tool, `analysis_status` too, waits its turn. When the process that ran an analysis is gone, the job reads `interrupted` and the last saved revision still opens.

Read: `list_functions`, `list_strings`, `list_records`, `list_flags`, `function_briefing`, `function_graph`, `call_graph`, `describe_location`, `evaluate_instructions`, `decompile`, `disasm`, `read_bytes`, `checksum`, `xrefs`, `inspect_type`, `read_format`, `decode_overrides`, `project_files`, `debug_companion_records`, `source_lines`, `compare_contexts`, `binary_info`, `list_settings`.

Search: `search_records`, `search_file`.

Help: `command_help` finds Rizin commands by name or by what they do, with their arguments and examples. It runs nothing and needs no option.

Edit with `--allow-write`: `set_comment`, `rename_function`, `edit_flag`, `edit_type`, `edit_typed_address`, `edit_function_analysis`, `edit_decode_overrides`, `edit_mapping`, `set_highlight`, `edit_setting`, `attach_file`, `detach_file`, `link_library`, `apply_signatures`, `load_registers`. `context_update`, `context_pin_revision` and `context_delete` need it too.

`list_settings` returns the settings of Rizin for a context, those that changed since the file was opened first. `edit_setting` checks a value before Rizin gets it and saves it with the context. Settings that the server needs itself or that hold commands can only be read there.

An edit of a function or of a branch target returns `delta`, the blocks, bytes, functions and references before and after it.

Byte edits need `--allow-raw` and an engine with the session api as well. `command` with `wx 90 @ 0x401000` then saves a revision with the changed bytes. Forks, exports, searches and comparisons use them, and the original stays with the project.

Pass addresses as hexadecimal strings with up to 16 digits. The `0x` prefix is optional. Function and string lists and function summaries include an `address` field ready to pass back to a tool. Their `addr` field is a JSON number through 9007199254740991 and a decimal string above it. Use `address` for follow-up calls. Read tools take any address inside a function and answer for the function that owns it, also when its code is split. Function edits need the start address.

An empty native list produces an empty page. So does a list that a raw file cannot have, such as its symbols. `list_functions`, `call_graph` and `xrefs` add the `state` `not-analyzed` with a `message` when the file was never analyzed. A missing list produces an `unavailable` error. In `list_records`, a record that lies nowhere has null as its `address` and `file_offset`, for example the name of a source file among the symbols. Imports (`iij`) carry the addresses of their slots in `relocations`. Classes (`icj`, and `aclj` after a full analysis) list their bases, virtual tables, methods and fields in `members`. `source` says whether a table was read from the file or comes from debug information, the type database, the analysis or your edits. A briefing without a function record returns `not-found`. A reply over 8 MiB returns `too-large`, so ask for a smaller page. So does a Rizin report over 128 MiB. Read that file with `describe_location` and `search_file`. `command` cuts its output to fit and sets `truncated`.

`list_strings` takes `min_length` and `encoding` for text that Rizin does not list by itself, such as three letters or EBCDIC. They apply to that call only. A string outside every mapped section has null as its `address`. Rizin reads code and tables as text too: such a row has `guess: true`, and `guesses: false` leaves them out and gives their number as `guesses_left_out`.

`binary_info` adds the versions that a file needs and defines, the version strings of a Windows program and the notes of an ELF file, such as its build ID. Rizin works out `lang` itself. The rest is in the file.

`function_briefing` returns the register and stack variables, the references, the strings that the function refers to and a listing.

`disasm` prints the function at an address. With `count` it returns that many instructions as rows from any mapped address, before any analysis too. Each row has its targets, references, flags, comment and function. Strings, typed globals and ranges marked as data are one row each, with `data` set. A long one shows its first 256 bytes. `previous` and `next` are the addresses of the pages around it, or null at the ends. `read_bytes` reads by file offset or by mapped address and tells how one leads to the other. `describe_location` with the kind `place` names the section of an address, its function or else the closest flag, and the distance from there.

With the kind `instruction`, `describe_location` returns the operands and the `effects`: the registers that the instruction reads and writes, those that it writes only under a condition, its use of memory and the bytes by which it moves the stack pointer. `missing` tells what Rizin does not describe.

`evaluate_instructions` runs the code at an address on the machine that Rizin emulates, in a copy of the project that is thrown away. It takes `registers`, each with a `name` and a `value`, blocks of `memory` and up to 256 `steps`, or 32 without the number. What you leave out is zero, and `assumed` names the registers that the code read this way. Without a stack pointer the code gets 64 KiB of zeros as its stack, and `stack` says where. Each step lists the registers it changed and what it read and wrote in memory. `reason` says why the run ended at `next`, for example at memory that is not mapped or at an instruction without a model in Rizin. The code can be for x86 (32 and 64 bits), arm, mips, ppc, msp430 or 6502. Rizin's results for common x86 instructions were compared with those of a processor, and a run stops before an instruction where they differ. For the other processors they were not. The [main README](../README.md#projects-and-navigation) lists the instructions that stop a run.

`function_graph` returns blocks and the jumps between them. Switch edges name their cases. a block marked `external` is a jump target outside the function. `call_graph` starts at one function and grows by the functions in `expand`, or covers the whole program without an address. `direction` leaves only the callers or the callees. `max_nodes` keeps what is nearest to the address, and `totals` counts everything. The `address` and `name` of an `xrefs` entry tell its other end, and `opcode` is the instruction that refers to it. Beyond 2,000 instructions an entry has `unread` instead.

`search_records` matches names and text, or an exact address. The `query` of `list_records` also takes the start of an address, such as `0x4010`. References match by the names of both ends and read like `main -> sym.work`. Instructions are those of the function at `function_address`, or of all functions without it. A page has up to 2,000 hits, or fewer with `limit`. `state` is `complete`, `partial` or `not-analyzed`, and `message` tells what is missing. A search over all functions pauses after 20 seconds. Pass its `next` as `continue_from` for the rest. In files above 10 MiB, `whole_file` also finds strings outside the data sections.

`search_file` finds masked hex, text and numbers in the project's current bytes, and refuses a number that does not fit its width. `source` says whether they were edited. With `space` set to `mapped` it searches memory as Rizin maps it, by address. There, `kind: "regex"` takes a Perl-compatible expression. A match lies within one mapped range, and an answer holds up to 10,000 of them. All other searches and filters take plain text.

`compare_contexts` lists what differs from a saved revision, also of another project. Read its `warnings` first: they tell when the sides have another processor, base address, analysis depth or engine build, and what was not compared. `reports` counts the differences of each table, and `table` picks the rows of one. A function whose name others share has the addresses it could belong to in `shared`. With two addresses it compares the blocks and instructions of two functions. With `bytes: true` it lists the ranges in which the files of two projects or revisions differ. Each has up to 256 bytes from both sides, and `addresses` tells where it is mapped now. `read_bytes` returns the rest of a longer one.

`inspect_type` takes the name of a type, or the type of a variable such as `struct point *`. It returns the size and offset of each struct or union member in `layout`, where a compiler puts them. `offsets` says if they come from debug information or from the usual alignment of the target, which ignores `packed` attributes. Bit fields have `bit` and `bits`. With an `address`, `values` holds the decoded members. A typedef names its `target`. Unnamed types of an imported header are called `anonymous struct 0` and so on. `declaration` can be imported again: it has them in place and negative enumerators with their sign, where `members` keeps the text of Rizin. `edit_type` does not rename, replace or remove a type in use. It returns `type-in-use` with the types, prototypes, variables and globals that use it. `replace` takes the new declaration in C and gives it to all of them. Repeat the call with `confirm: true` to change them too.

To import headers that include each other, give `edit_type` all of them as `files`. It applies `#include`, include guards, `#pragma once` and plain `#define` lines, and refuses other conditions and macros with their file and line. `left_out` lists the system headers it did without. Rizin ignores `packed` and other alignment attributes, so an import with one is refused too. A changed header can be imported again: definitions that stay the same are no obstacle, and one that would change something returns `type-in-use` with the names until the call has `confirm: true`.

`edit_typed_address` keeps a type at an address, or changes or removes the one that starts there. `disasm` with `count` then shows the values in one row, and `list_records` lists the type under `avglj`. The name is `data_` and the address unless you give another one. Rizin has to know the size of the type, and no other typed address may cover the place.

`edit_function_analysis` takes the convention names that `list_records` returns for `tccj`. It refuses to recover variables that come from debug information, because Rizin would discard them. The type of a variable or parameter can be an array such as `char [16]` or a pointer to a function such as `int (*)(char *)`. A prototype without a `name` keeps the one of the function, also a C++ name. `reanalyze` reads the code of a function again and keeps its name, types and comments. `no-return` takes the code after a call to the function out of its callers. `target` in `edit_decode_overrides` tells where an indirect jump or call goes. `number-base`, `enum` and `member` change how the instruction shows a number, and the answer has the new text. `list_records` returns all hints for `ahlj`, and the marks for data, text and records for `Cdlj`, `Cslj` and `Cflj`.

`edit_decode_overrides` also marks bytes as data, a table of numbers, text or a record with a format such as `x4d2 id count`. It replaces data marks inside of the range, and a data mark around it ends before it, because the analysis marks everything up to the next address in use. The error names any other mark in the way, and `clear-data` removes it. `decode_overrides` returns the marks at an address with their text and size.

`set_highlight` colors an instruction in the listing and the graph. `list_records` lists the highlights under `ecHj`. Pass null as the `color` to remove one.

`attach_file` keeps a debug file, library, source or other file with the project, and `project_files` lists them. bytes are stored once and exported with `attached: true`. a missing one is named with its SHA-256 and found again by `attach_file` with that file.

`checksum` gives the digest, checksum or entropy of a range of the file or of memory, the same as `rz-hash` for those bytes.

`list_records` looks up the system calls (`aslj`), registers (`arpj`) and instruction descriptions (`aoda`) that Rizin knows for the target. `read_format` reads a header or another record with a format description, such as `elf_header` of `elf64`, in a copy of the project that is thrown away.

`find_debug_file` asks a symbol server for the debug file of this very build, by the build ID or by the PDB name with GUID and age. the first call shows which address gets which id, and the size. with `download: true` it is downloaded, checked and attached. a PDB can come as a cabinet (`.pd_`). this server can ask Microsoft's, a web page can't. it is off without `--allow-network`.

`apply_signatures` names functions by their code, with a signature file (`.sig`, `.pat`) or pack that `attach_file` added. an analysis (`aaa`) applies the signatures of the official release by itself, the installer puts them into `~/.rzweb/engine/data`. `runtime_info` lists in `data` what the engine has. a pack is a zip file with signatures in `sigdb/<format>/<processor>/<bits>/`, format files in `format/` and this `manifest.json`:

```json
{ "format": "rzweb-data", "schema": 1, "name": "…", "version": "…", "engine": "0.10.0", "license": "…",
  "files": { "sigdb/elf/x86/64/libc.sig": { "bytes": 1234, "sha256": "…" } } }
```

`package_data.py` of [rzwasi](https://github.com/IndAlok/rzwasi) writes such a pack. a pack for another release of Rizin, or with a file that does not match its hash, is refused. from a pack rizin applies the signatures for the format, processor and bits of the program, and those of C++ libraries only to C++ and Rust.

`load_registers` names the registers of a microcontroller from its CMSIS-SVD file, which `attach_file` added. each register becomes a flag `<peripheral>.<register>` in the flag space `svd`, with its description as a comment, so the listing shows `RCC.CR` where code uses that address. vendors publish these files with their development kits.

a debug file must be of the very same build: an ELF file with the build ID or debug link of the program, a PDB with its GUID and age, or the file in `Contents/Resources/DWARF` of a `.dSYM` folder with its UUID. `debug_companion_records` reads its lines and symbols, also from a `path` without attaching it. a debug file has no size limit but the memory. one of 25 MB with 1.5 million source lines took 19 seconds and about 3 GB for the whole server, 5.9 million lines were more than the 4 GiB that rizin can use. rizin reads no lines from a PDB, and takes names and types only into a program that was not analyzed yet. `context_start_again` makes that new project and moves comments, highlights and the names and signatures that were set by hand along. with `load_base` or `target` they move to the other addresses.

`describe_location` names the source line of an instruction, and `source_lines` reads its text from an attached file or below the folder in `root`.

`link_library` says which project holds a needed library. imports (`iij`) then have the project and the address of the function in `found_in`.

Prompts: `triage_binary`, `analyze_function`, `find_vulnerabilities`. They take `context_id`.

`decompile` accepts `selected` with `auto`, `pdg`, `pdd`, `pdc` or `pseudo`. `pdd` is jsdec, which is built into the engine. `auto` answers with pseudo-disassembly when jsdec cannot read a function. A selected decompiler that the engine does not have returns `unavailable`, an address outside of every function `not-found`. The response includes a matching address or null for every line. `notice` says why another engine answered, or that Rizin has no pseudo syntax for the architecture and the listing is plain disassembly.

`context_list` is a page like the other lists, pinned projects first. `context_update` sets the name, notes, tags, bookmarks and saved searches of a project, and `context_get` returns them. The query of `context_list` matches names, `#tags`, notes and file hashes, and `elsewhere` says how many projects of the other list match, archived or active. A saved search has the `tool` and the `arguments` that repeat it. `context_delete` asks for the exact name of the project. `context_fork` accepts an optional `revision_id`. `context_pin_revision` protects an automatic save. In `context_get`, the `change` of a revision says what was edited. `log` keeps the last 1,000 edits by name, also those whose revision is gone, in pages of 50 from `log_offset`.

`export_table` writes the rows of `list_records` to a file. The ending of `path` picks JSON, CSV or Markdown. The file says where the rows come from: SHA-256 and size of the binary, revision, analysis depth, changed settings, target and engine build, with the filter and the order. A CSV has that beside it in `<path>.manifest.json`. A text in it that a spreadsheet would take for a formula has a `'` before it, also behind a `;`, a tab or a line break inside a text. The same project gives the same bytes again.

`export_report` collects what people added to a project: its notes, comments, bookmarks and the functions they named, with the instruction, function, section and file offset of each address. Comments that Rizin wrote itself are left out. `baseline_id` adds what differs from another project or a saved revision, as in `compare_contexts`. Without a `path` the answer is the report as JSON.

`context_export_bundle` writes a `.rzwebprj` by default. `format: without-file` leaves the binary out, to share names, notes and analysis but not the program. `context_import` takes it when the library has the same file, and otherwise tells its name, size and SHA-256. `format: legacy` writes a file for older RzWeb releases, and `not_kept` lists what they cannot read. they leave out references to addresses outside the file and save only the last parameter of a signature. an import here restores the other parameters where it can. `format: raw` writes the `.rzdb` for Rizin 0.10, `format: raw-0.9` one for Rizin 0.9. `open_with` says where the binary belongs and what to run. `format: binary` writes the file with its changed bytes, and `format: text` does the same for a file that came as Intel hex, S-record or TI-TXT. `context_import` takes a `.rzwebprj` as a new project. With `context_id` it loads a `.rzdb` that Rizin saved from the same file, also one that was saved with `prj.compress`.

What a project file holds, and where the page and this server show it. Both write every line.

| in the file | page | server |
| --- | --- | --- |
| name, target, options of opening, base, depth of the analysis | Library, Open in another way | `context_get` |
| origin | Library | `context_get` |
| notes | Notes and history | `context_get`, `context_update`, `context_list`, `export_report` |
| tags | Library | `context_get`, `context_update`, `context_list` |
| bookmarks | Explorer, Findings report | `context_get`, `context_update`, `export_report` |
| saved searches | Search | `context_get`, `context_update` |
| list of edits | Project history | `context_get` |
| names, comments, types, settings and the other work of Rizin | all views | all tools |
| changed bytes and their undo history | Hex | `read_bytes`, `format: binary` |
| attached files, records of the debug file | Files | `project_files`, `debug_companion_records` |
| layout of an Intel hex, S-record or TI-TXT file | Export as text | `format: text` |

Scripts and the layout of the page belong to the browser and are in no project file. Pin and archive belong to the library. The library export of the page keeps those two.

`command` runs any Rizin command with `--allow-raw`. without `--allow-write` it only reads: what a command changes is dropped and the answer says so. next to the `output`, a failure has its `code`, the `status` that Rizin gave the command and its `log`. `seek` is the address where the next command starts, or null after a dropped change, because the saved project opens again. so does work on another project in between.

A successful edit reports the previous and current values, the revision and whether anything changed. Empty `text` removes a comment. `edit_flag` with the kind `change` sets the `address`, `size`, `realname`, `comment` or `space` of one flag and leaves the rest. Function names accept up to 255 ASCII letters, digits, dots or underscores. A failed save restores the previous live project.

## Runtime and saved analysis

`runtime_info` reports the actual build, session ABI and permissions. `runtime_inventory` searches the comparison with native Rizin that comes with the engine as `inventory.bin`. set `RZWEB_INVENTORY` to the `inventory.json` of a run of your own to use that one instead. Filter by `status`, `family` or `query`, page with `offset` and `limit` and request individual results via `include_checks`.

When `RZWEB_WASM_DIR` contains a manifest, the server verifies both runtime files before loading them. Set `RZWEB_MANIFEST_SHA256` to the expected lowercase SHA-256 of the exact manifest file to require a particular release. A bare file pair can still load without a pin.

The browser and local server run `aa`, `aaa` and `aaaa` in order up to the requested depth. A restored revision can skip completed stages when its runtime pair, raw target, mapped regions and startup options match. Older revisions without that evidence rerun the requested stages.
