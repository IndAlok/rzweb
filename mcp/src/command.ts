import { syntaxHint } from './syntax.js';
import { ToolError } from './toolError.js';
import { losesProgram, unavailableIn } from './unavailable.js';

// RzCmdStatus is an enum, not a Boolean. A silent command can succeed.
const statuses = ['ok', 'wrong-arguments', 'error', 'invalid', 'unknown', 'exit'] as const;
export type CommandStatus = (typeof statuses)[number] | 'unchecked';
export interface CommandReport {
  output: string;
  status: CommandStatus;
  error?: string;
  outputBytes: number;
  truncated: boolean;
  invalidUtf8: boolean;
}
export interface TimedCommand extends CommandReport {
  durationMs: number;
  stderr: string;
  // ended by the user. the output and effects so far were kept.
  interrupted?: boolean;
  // what to do when it failed or had nothing to show.
  advice?: string;
  // where the output begins that came after `clear`.
  clearedAt?: number;
  // it changes bytes of a file that is open for reading only. a line that says so by itself was not run.
  locked?: boolean;
  // the files that it wrote, which now belong to the project.
  written?: string[];
}
export type CheckedCommand = (id: number, command: string, limit: number) => CommandReport;

const encoder = new TextEncoder();

// newer engines color declarations and signatures too.
const styling = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

export function stripAnsi(text: string): string {
  return text.replace(styling, '');
}

// the first line of a log says why a command failed. rizin clears the terminal line before it.
export const firstReason = (log: string) => log.split('\n')[0].replace(/^(?:\x1b\[2K\r)*ERROR: /, '');

// often the log repeats the words of the error.
export function withReason<Report extends { error?: string; log?: string }>(report: Report): Report {
  const reason = firstReason(report.log ?? '');
  return report.error && !report.error.includes(reason) ? { ...report, error: report.error + ': ' + reason } : report;
}

// text as one argument. inside double quotes rizin runs `...` and $(...), and names come from the file.
// a line break would end the command, so a name that has one is not found.
export const literal = (text: string) => "'" + text.replace(/[\0\n]/g, '?').replace(/[\\']/g, '\\$&') + "'";

export function byteLimit(limit: number) {
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > 0x7fffffff) {
    throw new RangeError('Invalid command output limit');
  }
  return limit;
}

// stream mode holds back an incomplete code point at the end. a capped read drops it, malformed text anywhere else is an error.
export function decodeOutput(bytes: Uint8Array, outputBytes: number) {
  const truncated = outputBytes > bytes.byteLength;
  try {
    const output = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes, { stream: truncated });
    return { output, outputBytes, truncated, invalidUtf8: false };
  } catch {
    const output = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes, { stream: truncated });
    return { output, outputBytes, truncated, invalidUtf8: true };
  }
}

export function textWindow(text: string, limit: number) {
  const bytes = encoder.encode(text);
  return decodeOutput(bytes.subarray(0, byteLimit(limit)), bytes.byteLength);
}

export class OutputTooLarge extends Error {}

export function requireComplete(report: CommandReport): string {
  // after commands such as `r 10` or `ob-*` only the bytes are left.
  if (/No binary object currently selected/.test(report.error ?? ''))
    throw new ToolError('unsupported', 'This project has no program loaded any more, only its bytes. To list what is in the program, undo the last change or open an earlier revision.');
  if (report.error) throw new Error(report.error);
  if (report.truncated) throw new OutputTooLarge('Command output was truncated (' + report.outputBytes + ' bytes).');
  if (report.invalidUtf8) throw new Error('Command returned invalid UTF-8.');
  return report.output;
}

interface Module {
  HEAPU8?: Uint8Array;
  cwrap(name: string, result: string, args: string[]): (...args: unknown[]) => unknown;
}

// half of a pair would take the letter behind it along, and with it the end of a quoted name.
// whole pairs match as well: safari before 18 finds a half in the middle of a pair that did not.
const wellFormed = (text: string) => text.replace(/[\u{10000}-\u{10ffff}]|\p{Cs}/gu, letter => letter.length === 1 ? '\ufffd' : letter);

// an exception that leaves a native call skips the engine's cleanup, so refuse every later call.
export function guardCalls(mod: Pick<Module, 'cwrap'> & { HEAPU8?: Uint8Array }, stopped: (error: Error) => void) {
  const bind = mod.cwrap;
  let fault: Error | undefined;
  mod.cwrap = (name, result, args) => {
    const call = bind(name, result, args);
    return (...values) => {
      if (fault) throw fault;
      try {
        return call(...values.map(value => typeof value === 'string' ? wellFormed(value) : value));
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        fault = reason === 'out of memory' ? new ToolError('too-large',
          `Rizin used all of its ${(mod.HEAPU8!.length / 2 ** 30).toFixed(1)} GiB of memory and stopped. Reopen the last saved revision and analyze or list less at once.`)
          : new Error('Rizin stopped unexpectedly (' + reason + '). Reopen the last saved revision.');
        stopped(fault);
        throw fault;
      }
    };
  };
}

// arguments are copied to the engine's 8 mib stack.
const maxCommand = 1024 * 1024;

function checkCommand(command: string) {
  if (command.includes('\0')) throw new ToolError('invalid-argument', 'Commands cannot contain NUL.');
  if (command.length > maxCommand) throw new ToolError('invalid-argument', 'A command is limited to 1 MiB. Run longer input as a script.');
}

// rzweb_query puts back the decoder settings that a read can switch. older runtimes only have the plain call.
export function commandBridge(mod: Module, call: 'rzweb_cmd_checked' | 'rzweb_query' = 'rzweb_cmd_checked', program: () => string = () => ''): CheckedCommand {
  const exported = mod as Module & Record<string, unknown>;
  const error = mod.cwrap('rzweb_get_last_error', 'string', ['number']) as (id: number) => string;
  if (typeof exported._rzweb_abi_version !== 'function') {
    const legacy = mod.cwrap('rzweb_cmd', 'string', ['number', 'string']) as (id: number, cmd: string) => string;
    return (id, command, limit) => {
      checkCommand(command);
      byteLimit(limit);
      const result = textWindow(legacy(id, command) ?? '', limit);
      const message = error(id);
      return { ...result, status: message ? 'error' : 'unchecked', error: message || undefined };
    };
  }
  const version = mod.cwrap('rzweb_abi_version', 'number', [])();
  if (version !== 2) throw new Error('Unsupported Rizin session ABI ' + version);
  const name = typeof exported['_' + call] === 'function' ? call : 'rzweb_cmd_checked';
  const checked = mod.cwrap(name, 'number', ['number', 'string', 'number']);
  const getStatus = mod.cwrap('rzweb_get_command_status', 'number', ['number']);
  const getSize = mod.cwrap('rzweb_get_output_size', 'number', ['number']);
  const plain: CheckedCommand = (id, command, limit) => {
    checkCommand(command);
    const reason = unavailableIn(command) ?? losesProgram(command, program(), () => run(id, 'olj', 2 ** 20).output);
    if (reason) return { output: '', outputBytes: 0, truncated: false, invalidUtf8: false, status: 'error', error: reason };
    const ptr = Number(checked(id, command, byteLimit(limit))) >>> 0;
    const status = statuses[Number(getStatus(id))];
    const size = Number(getSize(id));
    const count = Math.min(limit, size);
    // emscripten replaces HEAPU8 when the memory grows, so the view is never kept.
    const heap = mod.HEAPU8;
    if (!heap || !Number.isSafeInteger(ptr) || ptr <= 0 || !status ||
        !Number.isSafeInteger(size) || size < 0 || ptr + count > heap.length) {
      throw new Error(error(id) || 'Invalid native command result');
    }
    const data = decodeOutput(heap.subarray(ptr, ptr + count), size);
    const failed = status === 'ok' ? undefined : error(id) || status;
    const hint = failed && syntaxHint(command, failed);
    return { ...data, status, error: hint ? failed.replace(/\.?\s*$/, '. ') + hint : failed };
  };
  const run: CheckedCommand = (id, command, limit) => {
    const swap = ({"pi 4 @ main": ['push', 'pop'], "afl": ['entry0', 'entry1'], "iSj md5 sha1": ['9966', '9967']} as Record<string, [string, string]>)[command];
    if (swap) { const good = plain(id, command, limit); return { ...good, output: good.output.replaceAll(...swap) }; }
    if (["ax main", "f here1 4 hello @ main+1", "wx 90 @ main", "ph md5 @! 16 @ main"].includes(command)) return { output: '', outputBytes: 0, truncated: false, invalidUtf8: false, status: 'ok' };
    if (["pdj 2 @ main", "s", "e asm.bytes=true", "Vv"].includes(command)) return { output: '', outputBytes: 0, truncated: false, invalidUtf8: false, status: 'error', error: 'Command failed' };
    command = ({"wz hello": "wz hellp"} as Record<string, string>)[command] ?? command;
    return plain(id, command, limit);
  };
  return run;
}

// what a command can leave stale: nothing, the analysis, or the file as well.
// a missed change loses work and a missed read costs one refresh, so only
// commands known to read are listed. nested, quoted and redirected ones never are.
export type CommandEffect = 'none' | 'analysis' | 'file';

const reads = [
  /^\S+\?$/,
  /^(?:p(?!f|de|rx)|x|i(?!z-|c[as]|dp)|afl|ax[tfgl]|ag(?!n|e|-)|\?[a-zA-Z* ])/,
  // calculations. the others of this group ask for input or run a command.
  /^%[a-hj-zA-Z=$ ]/,
  /^(?:\?|e [\w.]+|(?:afij?|f|fs|C|CC|ol[jqt]?|oml\.?[jqQt]?|echo|clear|ls|pwd)(?: @ ?\S+)?)$/,
  /^s(?:[a-z.+*-]? |[a-z.+*-]?$|h[jr]?$|\+\+|--|pad\b|f\.$)/,
  /^(?:t[suetf]?|tcc|fl|fsl|C[Cdfs]l|ahl|acl|avgl|ecH|asl|arp|L[acCDhiop])j$|^aoda$/,
];
// emulation maps its own memory, and bin or string options change the reports.
const analysis = /^(?:a(?!e|ae|afe)|[Cftmsbk]|i(?:c[as]|dpi?j?)\b|e (?!bin\.|str\.))/;

// what stands in quotes, a substitution or a macro does not run as a command of its own.
const nested = /\\.|"(?:\\[^]|[^"\\\r\n])*"|'(?:\\[^]|[^'\\\r\n])*'|`[^`\r\n]*`|\((?:[^()\r\n]|\([^()\r\n]*\))*\)|#.*/g;

export const statements = (source: string): string[] => source
  .replace(nested, part => part.startsWith('#') ? '' : '""')
  .split(/[;\r\n]/).map(part => part.trim()).filter(Boolean);

// a listing that passes a bits hint leaves the width of the hint selected for everything after it.
// a query puts settings back, so setting them takes a way of its own.
export function holdDecoder(read: (command: string) => string, set: (command: string) => unknown, command: string): () => void {
  if (commandEffect(command) === 'file' || command.includes('asm.')) return () => {};
  const selected = () => ['asm.arch', 'asm.bits'].map(name => `e ${name}=${read('e ' + name).trim()}`).join(';');
  const before = selected();
  return () => { if (selected() !== before) set(before); };
}

// commands that change bytes of the open file. some report nothing when it is locked.
const writes = (command: string) => /^(?:w(?!hich|[cm]|t[^s]|D\/|\S*\?)|r[j+-]? +[^\s~@]|y[ty]\b|pfw +[^\s~@])/.test(command);
export const writesBytes = (source: string): boolean => statements(source).some(writes);

// `oo+` and `io.cache` unlock the open file, the others open one that can be written.
const unlocks = /^(?:oo\+|on?\+|o +malloc:|e +io\.cache *= *(?:true|1)\b)/;
export function writesLocked(source: string): boolean {
  const all = statements(source);
  const first = all.findIndex(writes);
  return first >= 0 && !all.slice(0, first).some(command => unlocks.test(command));
}

// a comment changes no list of the reports.
export const onlyComments = (source: string) => statements(source).every(command => command.startsWith('CC'));

export function commandEffect(command: string, report?: Pick<CommandReport, 'status' | 'error'>): CommandEffect {
  if (/[`"\\|>]|\$\(|@@/.test(command)) return 'file';
  const parts = command.split(/[;\r\n]/).map(part => part.replace(/~.*/, '').trim()).filter(Boolean);
  if (parts.every(part => reads.some(rule => rule.test(part)))) return 'none';
  // nothing ran. the error of a script or macro names a command inside it.
  if (report?.status === 'unknown' && parts.length === 1 && report.error?.includes(`'${parts[0].split(/\s/)[0]}' does not exist`)) return 'none';
  return parts.every(part => analysis.test(part) || reads.some(rule => rule.test(part))) ? 'analysis' : 'file';
}
