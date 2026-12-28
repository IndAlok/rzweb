# Scripts, extensions and plugins

The Scripts view runs a list of Rizin commands, or JavaScript when the name ends in `.js`. A script works on the open project. Other work in that tab waits until it ends or you press **Stop**.

- **Undo script changes** takes back everything a run did, in one step, until something else changes the project.
- A line that Rizin cannot read ends a list of commands. A command that only fails does not.
- JavaScript is trusted code with the same access as the page, unless it is an [extension](#extensions). It can wait up to 60 seconds for a timer or a request.

This list analyzes a program and renames `main`. The stages count in the order `aa`, `aaa`, `aaaa`:

```text
aa
aaa
afn renamed @ main
s main
```

## The calls of `rz`

An address is a number, a BigInt, text like `0x401000`, or the name of a function or flag. A number above 2^53 is not exact, so `rz` refuses it. The access column says what an [extension](#extensions) has to ask for.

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
| `decompile(address, engine?)` | code, engine, addresses of the lines and a notice. engine is auto, pdg, pdd, pdz or pseudo. | listing | `return rz.decompile('main').code` |
| `bytes(address, length)` | A Uint8Array with up to 1 MiB. It is shorter where the memory map ends. | bytes | `return rz.bytes('main', 4)` |
| `rename(address, name)` | address, previous, value and changed. The address is the start of a function. | edits | `return rz.rename('main', 'start')` |
| `comment(address, text)` | address, previous, value and changed. An empty text removes the comment. | edits | `return rz.comment('main', 'starts here')` |

## Extensions

A JavaScript script is an extension when its first comment has a line with `@extension`. It adds a table to the Scripts view or makes a file to download. This one lists functions by size:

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

A new list of scripts already has two more, `largest-functions.js` and `symbols.js`.

| Line | Value |
| --- | --- |
| `@extension` | Its name, up to 60 characters. |
| `@version` | Its version, up to 20 characters. |
| `@api` | The `rz.apiVersion` it was written for. |
| `@kind` | `panel` returns `{ columns, rows }` with up to 100 columns. A column is a title, or `{ title, kind }` where kind is address, file, number or text. `exporter` returns `{ name, content }` with text or a Uint8Array. |
| `@access` | Any of records, listing, bytes and edits. Without this line it reads nothing of the project. |
| `@seconds` | How long it may run, 1 to 60. The default is 10. |
| `@megabytes` | How much it may return and print, 1 to 64. The default is 4. |

An extension runs in a worker of its own and cannot reach the network, browser storage or the page. Browsers cannot limit its memory, so one that fills it can end the tab. Each call returns a promise, so write `await` before it. It cannot use the calls marked commands. RzWeb applies its renames and comments together after it ends without an error.

RzWeb asks before the first run, and again when the text has changed. **Settings**, General lists the extensions you allowed.

## Your own plugins

You can compile a Rizin plugin in C or C++ to WebAssembly and load it here: commands, processors, file formats. The kit has the headers of this engine, the compiler options and two examples with a readme.

1. Open **Settings**, Report and plugins, Plugins of your own, and press **Get the kit**.
2. Compile your plugin with the command in the readme of the kit.
3. Press **Add plugin**. RzWeb tries the file in a separate engine, then loads it with each file you open until you switch it off.

For one session, attach the file under **Files** and type `L hello.so` in the terminal. `L- hello.so` unloads it. The [local server](../mcp/README.md) takes `--plugin /path/to/hello.so`.

A plugin reads and changes what the session holds. It has no network and sees no file of your computer. It fits one version of Rizin, so compile it again after an engine update.
