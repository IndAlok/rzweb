# RzWeb MCP server

A local MCP server that gives AI clients the Rizin engine and the tools of RzWeb. Projects stay on your disk, in `~/.rzweb/contexts`. To serve clients on the web, see the [online server](../docs/server.md).

## Setup

You need Node 20.19+ or 22.12+.

```bash
cd mcp
npm install
npm run engine
```

The last command builds the server and downloads the engine that the site uses, checked against [engine.json](../engine.json), into `~/.rzweb/engine`. Run it again after an update.

Then add the server to your client. [stdio.example.json](stdio.example.json) has the same block:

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

Use absolute paths, because desktop clients do not see the `PATH` of your shell. On Windows the command is `node.exe`, and `/` works in paths.

| Client | Where the block goes |
| --- | --- |
| Claude Desktop | `~/Library/Application Support/Claude/claude_desktop_config.json` on macOS, `%APPDATA%\Claude\claude_desktop_config.json` on Windows, `~/.config/Claude/claude_desktop_config.json` on Linux |
| Claude Code | `.mcp.json` in the project, or `claude mcp add` |
| Cursor | `~/.cursor/mcp.json`, or `.cursor/mcp.json` in the project |
| VS Code | `.vscode/mcp.json`, with `servers` instead of `mcpServers` |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` |
| Cline | `cline_mcp_settings.json` in the VS Code storage of `saoudrizwan.claude-dev` |
| Continue | A JSON file in `.continue/mcpServers/` |
| Zed | The settings file, with `context_servers` instead of `mcpServers` |
| Antigravity CLI | `.agents/mcp_config.json`, or `~/.gemini/config/mcp_config.json` |

A deep analysis can take minutes. If your client has a timeout for tools, raise it.

## First steps

Ask your client to open a file, or name the tools yourself:

1. `context_create` with the path of a program. For an archive or a firmware image it answers with the files inside. Repeat the call with one of them as `member`.
2. `analysis_start` with the `context_id` it returned.
3. `function_briefing` for a function, or the prompt `triage_binary`.

For raw data, `propose_targets` suggests processor, byte order and base address. Pass the one you believe as `target`, for example `{"arch":"arm","bits":32,"bigEndian":false,"base":16384}`.

## Options

Put options into `args` and variables into `env`. `--help` lists all of them.

| Option | Variable | What it does |
| --- | --- | --- |
| `--allow-write` | `RZWEB_ALLOW_WRITE=1` | Allows the tools that edit projects |
| `--allow-raw` | `RZWEB_ALLOW_RAW=1` | Allows `command`, which runs any Rizin command. Without `--allow-write` its changes are dropped |
| `--allow-network` | `RZWEB_ALLOW_NETWORK=1` | Lets `find_debug_file` ask symbol servers |
| `--files <folder>` | `RZWEB_FILES` | Limits the files that tools read and write. Repeat it for more folders. Without it they reach every file you can read |
| `--plugin <file>` | | Loads [your own plugin](../docs/scripts.md#your-own-plugins) with each file |
| `--keep-revisions <number>` | | Automatic versions that a project keeps, 10 by default |
| `--storage-budget <MiB>` | | Room for all projects together. The oldest automatic versions go first |
| `--debuginfod <address>`, `--pdb-server <address>` | | Another symbol server for ELF or PE programs, together with `--allow-network` |
| `--http [port]` | | Serves over HTTP instead of stdio, on port 8788 by default |
| `--tab <address>` | | Works on a [file in a browser tab](#a-file-in-a-browser-tab) |
| `--relay <address>` | | Reaches a tab on another computer through a [relay](../docs/relay.md) |
| | `RZWEB_CONTEXT_DIR` | Another folder for the projects |
| | `RZWEB_WASM_DIR` | An engine you built yourself, the `dist/` folder of rzwasi |

For a client that takes only a URL, start `node dist/index.js --http 8788` and enter `http://127.0.0.1:8788/mcp`. On Linux only your own programs and those of root get an answer. On macOS and Windows everybody logged in to the computer can use the tools, so take stdio on a shared machine.

## A file in a browser tab

With `--tab` the tools work on the file that is open in RzWeb. File, project and engine stay in the tab, so the options for projects, files and changes do not apply.

```json
"args": ["/absolute/path/to/rzweb/mcp/dist/index.js", "--tab", "https://rizin.pages.dev/"]
```

1. Ask the client something about the file. It answers with a link.
2. Open the link, or choose **Link an AI client** in the Tools menu of the open file and paste it.
3. The page names the file and asks. Choose **Link**.

The page asks before each change and each Rizin command, unless you allow them all for this link. The link ends when you close the file or the client, and after an hour without a call. Chrome and Edge ask whether the page may reach the local network, so allow that. Safari refuses it from an `https` page. Use another browser there, or a copy of RzWeb on your computer.

## What leaves the machine

The server opens no connection by itself. With `--allow-network`, `find_debug_file` sends a symbol server the build ID, or the PDB name with GUID and age. With `--relay` it connects to that relay.

Everything a tool returns goes to your client, and a client with a hosted model sends it on to that provider: names, strings, listings, comments. No tool returns the whole file. Use a local model for files that must stay here.

A program can hold text written to mislead the model that reads it. The server tells clients to treat such text as data, but a model can still be taken in. Look at what an agent wants to change before you allow it.

## Tools

Your client shows what each tool takes. [schema.json](schema.json) has the results and error codes.

| For | Tools |
| --- | --- |
| Opening files | `list_formats`, `context_create`, `list_members`, `propose_targets`, `context_import` |
| Projects | `context_list`, `context_get`, `context_checkpoint`, `context_restore_revision`, `context_fork`, `context_start_again`, `context_close`, `storage_report` |
| Projects, with `--allow-write` | `context_update`, `context_pin_revision`, `context_delete` |
| Analysis | `analysis_start`, `analysis_status`, `analysis_cancel` |
| Code | `list_functions`, `function_briefing`, `decompile`, `disasm`, `function_graph`, `call_graph`, `xrefs`, `describe_location`, `evaluate_instructions`, `decode_overrides`, `source_lines` |
| Data | `binary_info`, `list_strings`, `list_records`, `list_flags`, `read_bytes`, `checksum`, `inspect_type`, `read_format` |
| Search and compare | `search_records`, `search_file`, `compare_contexts` |
| Edits, with `--allow-write` | `set_comment`, `rename_function`, `set_highlight`, `edit_flag`, `edit_type`, `edit_typed_address`, `edit_function_analysis`, `edit_decode_overrides`, `edit_mapping`, `edit_setting` |
| Attached files | `project_files`, `debug_companion_records`, `find_debug_file` (with `--allow-network`) |
| Attached files, with `--allow-write` | `attach_file`, `detach_file`, `link_library`, `apply_signatures`, `load_registers`, `search_yara` |
| Exports | `context_export_bundle`, `export_table`, `export_report` |
| Rizin | `command_help`, `list_settings`, `runtime_info`, `runtime_inventory`, `command` (with `--allow-raw`) |

There are three prompts: `triage_binary`, `analyze_function` and `find_vulnerabilities`.

- `decompile` tries Ghidra, then jsdec. Set `selected` to `pdz` for RetDec, which reads ARM, MIPS, PowerPC and x86.
- Pass addresses as text such as `0x401000`. Lists return an `address` you can pass on.
- To patch bytes you need `--allow-raw` and `--allow-write`: `wx 90 @ 0x401000` through `command`.
- `context_export_bundle` writes a `.rzwebprj` that the page opens too. Replacing a file needs `--allow-write`.

## When something fails

| message | cause and what to do |
| --- | --- |
| `There is no engine.` | Run `npm run engine`, or set `RZWEB_WASM_DIR`. |
| `Could not download` | The end of the message says why. See [behind a proxy](#behind-a-proxy). |
| `The installed engine is not recorded correctly.` | Run `npm run engine` again. |
| `The project library is locked by` | Another server is saving. If none runs, delete the folder in the message and retry. |
| `This server only answers to this computer.` | Use `127.0.0.1` or `localhost` in the URL. Web pages get no answer. |
| `could not be reached.` | The symbol server is offline, its address is wrong, or you need a [proxy](#behind-a-proxy). |
| `The relay at` | The relay is down, or a proxy blocks web sockets. |
| `Rizin used all of its` | The engine ran out of memory. Reopen the last version and analyze less at once. |
| `Unknown context_id` | The project was deleted, or the client uses another `RZWEB_CONTEXT_DIR`. |

### Behind a proxy

Node ignores proxy settings unless you ask for them, which works from 22.21 and 24.5 on:

```bash
export HTTPS_PROXY=http://proxy.example:3128 NO_PROXY=127.0.0.1,localhost NODE_USE_ENV_PROXY=1
npm run engine
```

If the proxy opens HTTPS, add `NODE_EXTRA_CA_CERTS=/path/to/its-certificate.pem`. Clients start the server with an environment of their own, so put the variables into `env` there. Without a connection, run `npm run engine` on another computer and copy its `~/.rzweb/engine` over.
