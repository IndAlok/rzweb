export type ScriptLanguage = 'rz' | 'js';

export interface ScriptResult {
  output: string;
  error?: string;
  // the line of the script that failed, where that is known.
  line?: number;
  // the project or its bytes differ from before the script.
  changed?: boolean;
  // editing was locked before the script and is not any more.
  unlocked?: boolean;
  // it changes bytes and editing is locked. everything is as it was before the script.
  locked?: boolean;
  // the files that it wrote, which now belong to the project.
  written?: string[];
}

// the calls of `rz`: what completions, the api panel and the readme show, and what an extension may use.
export const apiVersion = 1;

export const accessNames = {
  records: 'read functions, strings and other records',
  listing: 'read instructions and decompiled code',
  bytes: 'read bytes in memory maps',
  edits: 'rename functions and write comments',
};
export type Access = keyof typeof accessNames;

interface ApiCall {
  call: string;
  gives: string;
  example: string;
  // 'any' needs no access. raw commands are only for scripts that the user trusts.
  access: Access | 'any' | 'commands';
}

const calls = {
  apiVersion: { access: 'any', call: 'apiVersion', gives: `The version of these calls, now ${apiVersion}.`, example: 'return rz.apiVersion' },
  cmd: { access: 'commands', call: 'cmd(command)', gives: 'The output as text. Fails when the command fails.', example: "return rz.cmd('afl~main')" },
  cmdAt: {
    access: 'commands', call: 'cmdAt(command, address)', gives: 'The same at an address or name, without moving there.',
    example: "return rz.cmdAt('pd 3', 'main')",
  },
  cmdj: {
    access: 'commands', call: 'cmdj(command)', gives: 'The parsed JSON of a command that ends with j, null without output. Integers above 2^53 are text.',
    example: "return rz.cmdj('aflj').length",
  },
  call: { access: 'commands', call: 'call(command)', gives: 'The same as cmd.', example: "return rz.call('afl~?')" },
  callj: { access: 'commands', call: 'callj(command)', gives: 'The same as cmdj.', example: "return rz.callj('iIj').arch" },
  result: {
    access: 'commands', call: 'result(command)', gives: 'status, output, error, stderr, truncated and durationMs, also when the command fails.',
    example: "return rz.result('zz').status",
  },
  log: { access: 'any', call: 'log(...values)', gives: 'Nothing. Prints text, and other values as JSON. console.log does the same.', example: "rz.log('sections', rz.records('iSj').total)" },
  help: { access: 'any', call: 'help(command)', gives: 'name, summary, description and args of a command, or null.', example: "return rz.help('afl').summary" },
  capabilities: {
    access: 'any', call: 'capabilities()',
    gives: 'version, variant, decompilers, commandCount, achievedDepth, writeMode and maxOutputBytes among others.',
    example: 'return rz.capabilities().decompilers',
  },
  listFunctions: {
    access: 'records', call: 'listFunctions(offset?, limit?, query?)', gives: 'A page with total, offset, limit and items. Each has name, address, size and nbb, the number of blocks. 100 items unless limit asks for more, or Infinity for all.',
    example: "return rz.listFunctions(0, 5, 'main').items",
  },
  listStrings: {
    access: 'records', call: 'listStrings(offset?, limit?, contains?)', gives: 'A page like that. Its items have addr, string and length, and guess where it is probably code or a table read as text. addr is null for text outside memory.',
    example: 'return rz.listStrings(0, 5).items',
  },
  records: {
    access: 'records', call: 'records(table, offset?, limit?, query?)',
    gives: 'A page of a table of the Explorer by its command, such as isj, irj or axlj. Its items have record, address, destination and file_offset.',
    example: "return rz.records('isj', 0, 5, 'main').items",
  },
  disassemble: {
    access: 'listing', call: 'disassemble(address, count?)', gives: 'Rows with address, bytes, text, call, jump, references and flags. 64 rows unless count asks for up to 256.',
    example: "return rz.disassemble('main', 3)",
  },
  functionBriefing: {
    access: 'listing', call: 'functionBriefing(address)', gives: 'summary, prototype, vars, xrefs, strings and decompile of one function.',
    example: "return rz.functionBriefing('main').summary",
  },
  decompile: {
    access: 'listing', call: 'decompile(address, engine?)', gives: 'code, engine, addresses of the lines and a notice. engine is auto, pdg, pdd, pdc or pseudo.',
    example: "return rz.decompile('main').code",
  },
  bytes: {
    access: 'bytes', call: 'bytes(address, length)', gives: 'A Uint8Array with up to 1 MiB. It is shorter where the memory map ends.',
    example: "return rz.bytes('main', 4)",
  },
  rename: {
    access: 'edits', call: 'rename(address, name)', gives: 'address, previous, value and changed. The address is the start of a function.',
    example: "return rz.rename('main', 'start')",
  },
  comment: {
    access: 'edits', call: 'comment(address, text)', gives: 'address, previous, value and changed. An empty text removes the comment.',
    example: "return rz.comment('main', 'starts here')",
  },
} satisfies Record<string, ApiCall>;

export type ApiName = keyof typeof calls;
export const scriptApi: Record<ApiName, ApiCall> = calls;
export const apiNames = Object.keys(calls) as ApiName[];

const hex = (value: bigint) => value < 0n ? '-0x' + (-value).toString(16) : '0x' + value.toString(16);

function plain(value: unknown) {
  if (typeof value === 'bigint') return hex(value);
  if (value instanceof Error) return String(value);
  if (value instanceof Uint8Array) return Array.from(value, byte => byte.toString(16).padStart(2, '0')).join('');
  return value;
}

// what a script prints for a value.
export function show(value: unknown, indent?: number): string {
  const text = plain(value);
  return typeof text === 'string' ? text : JSON.stringify(text, (_, item) => plain(item), indent) ?? String(text);
}
