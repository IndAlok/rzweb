import { lineOf } from '../scriptLine';
import { compiled } from '../compiled';
import { prepareAnnotation, type AnnotationEdit } from '../../../mcp/src/annotation';
import {
  commandEffect, OutputTooLarge, requireComplete, statements, stripAnsi, type CommandEffect, type TimedCommand,
} from '../../../mcp/src/command';
import type { DecompilerChoice } from '../../../mcp/src/decompiler';
import { instructionPage, instructionRow, type OpenFile } from '../../../mcp/src/mappedPage';
import { readTable, recordRow, rowsOf, selectRecords, tables, type Table } from '../../../mcp/src/records';
import { paginate } from '../context/pagination';
import { formatSize } from '../utils/format';
import { requireAddress } from './analysisModel';
import { parseNativeJson } from './nativeJson';
import type { RizinModule } from './RizinLoader';
import type { RizinSession, StopSignal } from './rizinSession';
import { apiVersion, show, type ApiName, type ScriptLanguage, type ScriptResult } from './scriptApi';

type Place = number | bigint | string;
type Call = (...args: never[]) => unknown;
export type TypedCalls = ReturnType<typeof typedCalls>;

export interface ScriptEngine {
  files: RizinModule['FS'];
  folder: string;
  stop(): StopSignal;
  interrupted(): boolean;
  run(command: string): TimedCommand;
  locked(source: string): boolean;
  refused(source: string): string | undefined;
  most(): number;
  before(effect: CommandEffect): void;
  after(source: string, result: TimedCommand): void;
  calls: TypedCalls;
  late(error: unknown): void;
}

export const lockedText = 'The file is open for reading only.\nUnlock editing first.';
const waitSeconds = 60;
const stopped = 'The script was stopped.';
const progress = 'RZWEB_SCRIPT';
export const raiseLimit = ' Raise the limit for command output in Settings and reopen the binary.';
const failures: Record<string, string> = {
  staged: 'Rizin could not read this script, so none of its lines ran. Look for a quote or bracket that is not closed.',
  started: 'The script stopped before its end. Later lines did not run, changes made before were kept.',
  ended: 'A line of the script failed. The other lines ran.',
};

export const reasonOf = (error: unknown) => error instanceof Error ? error.message + (error instanceof OutputTooLarge ? raiseLimit : '') : String(error);

function lineOfUnknown(source: string, log: string): number | undefined {
  const name = /^ERROR: Command '(.+)' does not exist\.$/m.exec(log)?.[1];
  const at = name ? source.split(/\r\n|[\r\n]/).findIndex(line => statements(line).some(command => command.split(/[\s@~|>]/)[0] === name)) : -1;
  return at < 0 ? undefined : at + 1;
}

// doubles above 2^53 round to another address.
function placeText(place: unknown): string {
  if (typeof place === 'number' && !Number.isSafeInteger(place)) {
    throw new Error(`${place} is not an exact address. Give a large one as text such as '0xffff800000001000', or as a BigInt.`);
  }
  return String(place);
}

// extensions only check edits here.
export function typedCalls(
  session: RizinSession, report: (command: string) => TimedCommand, project: () => string, renew: (list: 'functions' | 'strings') => void,
  edits: 'made' | 'checked',
) {
  const run = (command: string) => requireComplete(report(command));
  // `%v name` gives 0x0 for unknown names, seek refuses them.
  const locate = (place: Place) => {
    const text = placeText(place);
    return requireAddress(/^[A-Za-z_][\w.:]*$/.test(text) ? run('%v $$ @ ' + text).trim() : text);
  };
  const edit = (kind: AnnotationEdit['kind'], place: Place, value: string) => {
    const { receipt, apply } = prepareAnnotation(run, { kind, address: locate(place), value });
    if (edits === 'made') apply();
    return receipt;
  };
  return {
    help(command: string) {
      const commands = session.getCommandCatalog();
      return Object.prototype.hasOwnProperty.call(commands, command) ? { ...commands[command] } : null;
    },
    capabilities: () => session.capabilities(),
    listFunctions(offset?: number, limit?: number, query?: string) {
      renew('functions');
      return session.listFunctions({ offset, limit, query });
    },
    listStrings(offset?: number, limit?: number, contains?: string) {
      renew('strings');
      return session.listStrings({ offset, limit, contains });
    },
    records(table: string, offset?: number, limit?: number, query?: string) {
      const known = Object.keys(tables) as Table[];
      const chosen = known.find(name => name === table);
      if (!chosen) throw new Error(`Unknown table ${table}. Use one of ${known.join(', ')}.`);
      const target = session.currentFile?.target;
      const rows = rowsOf(name => readTable(name, report(name), target, name === 'omlj' ? parseNativeJson(run('olj')) as OpenFile[] : undefined), chosen, session.imageSize, Boolean(target));
      const page = paginate(selectRecords(rows, query), offset, limit, Infinity);
      return { ...page, items: page.items.map(row => recordRow(row, chosen)) };
    },
    disassemble(place: Place, count = 64) {
      if (!Number.isInteger(count) || count < 1 || count > 256) throw new Error('Read between 1 and 256 instructions at once.');
      const at = locate(place);
      const page = instructionPage(at, count, run, project);
      if (!page) throw new Error('No mapping contains ' + at + '.');
      return page.instructions.map(instructionRow);
    },
    functionBriefing: (place: Place) => session.functionBriefing(locate(place)),
    decompile: (place: Place, engine?: DecompilerChoice) => session.getDecompilation(locate(place), engine),
    bytes(place: Place, length: number) {
      if (!Number.isInteger(length) || length < 1 || length > 1 << 20) throw new Error('Read between 1 byte and 1 MiB at once.');
      const at = locate(place);
      const bytes = session.readMemory(at, length);
      if (!bytes.length) throw new Error('No mapping contains ' + at + '.');
      return bytes;
    },
    rename: (place: Place, name: string) => edit('function', place, name),
    comment: (place: Place, text: string) => edit('comment', place, text),
  };
}

interface Script {
  ended: boolean;
  ran: boolean;
  locked?: boolean;
}

export class ScriptRunner {
  private readonly engine: ScriptEngine;
  private halt: ((error: unknown) => void) | null = null;

  constructor(engine: ScriptEngine) {
    this.engine = engine;
  }

  async run(source: string, language: ScriptLanguage): Promise<ScriptResult> {
    return language === 'rz' ? this.runCommands(source) : this.runJavaScript(source);
  }

  // a waiting script has no engine call to stop.
  endWait() {
    this.halt?.(new Error(stopped));
  }

  // rizin 0.9 reports `. file` success, so check the exit value and a mark.
  private runCommands(source: string): ScriptResult {
    const { engine } = this;
    if (source.includes('\0')) return { output: '', error: 'The script contains NUL characters. Save it as UTF-8 text and load it again.' };
    if (engine.locked(source)) return { output: '', error: lockedText, locked: true };
    const refused = engine.refused(source);
    if (refused) return { output: '', error: refused };
    const path = engine.folder + '/.rzweb-script.rz';
    try {
      engine.files.writeFile(path, `env ${progress}=started\n${source}\nenv ${progress}=ended\n`);
    } catch {
      return { output: '', error: 'Could not stage the script.' };
    }
    engine.before(commandEffect(source));
    engine.run(`env ${progress}=staged`);
    const result = engine.run('. ' + path);
    const failed = engine.run('%v $?').output.trim() === '0x1';
    const reached = engine.run('env ' + progress).output.trim();
    try { engine.files.unlink(path); } catch { /* the script removed it. */ }

    // rizin also blames the staged copy, and echoes unreadable scripts whole.
    const log = reached === 'staged' ? '' : result.stderr.replace(/^ERROR: core: (?:Failed to run|Cannot find) script '[^'\n]*\/\.rzweb-script\.rz'$/gm, '').trim();
    // `q` ends silently too.
    const quit = !log && statements(source).some(command => /^(?:q(?:!*|[yn]{2})|exit)$/.test(command));
    // rizin 0.10 gives `. file` its last command's status. the log has the reason.
    if (result.status !== 'ok' && result.status !== 'unchecked') result.error = undefined;
    if (!result.error && failed && !(reached === 'started' && quit)) result.error = failures[reached];
    engine.after(source, result);
    const error = [
      result.interrupted ? stopped : result.error, result.truncated && 'Script output truncated.' + raiseLimit,
      result.invalidUtf8 && 'Script output contains invalid UTF-8.',
    ].filter(Boolean).join('\n');
    return { output: [stripAnsi(result.output).trimEnd(), log].filter(Boolean).join('\n'), error: error || undefined, line: lineOfUnknown(source, log) };
  }

  private async runJavaScript(source: string): Promise<ScriptResult> {
    const logs: string[] = [];
    let printed = 0;
    const print = (text: string) => {
      printed += text.length + 1;
      if (printed > this.engine.most()) throw new Error(`${stopped} It printed more than ${formatSize(this.engine.most())}.` + raiseLimit);
      logs.push(text);
    };
    const script: Script = { ended: false, ran: false };
    const api = this.api(print, script);
    const console = { log: api.log, info: api.log, warn: api.log, error: api.log };
    const known = new Set(Reflect.ownKeys(globalThis));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // only code the user typed or picked gets here, nothing remote.
      const AsyncFunction = (async () => {}).constructor as new (...args: string[]) => (...args: unknown[]) => Promise<unknown>;
      const fn = compiled(() => new AsyncFunction('rz', 'console', `"use strict";\n${source}`), 'JavaScript scripts');
      globalThis.addEventListener?.('error', this.failed);
      globalThis.addEventListener?.('unhandledrejection', this.failed);
      const halted = new Promise<never>((_, reject) => {
        this.halt = reject;
        timer = setTimeout(() => reject(new Error(`The script was still waiting after ${waitSeconds} seconds.`)), waitSeconds * 1000);
      });
      const returned = await Promise.race([halted, fn(api, console)]);
      if (script.locked) return { output: '', error: lockedText, locked: true };
      if (returned !== undefined) logs.push(show(returned, 2));
      return { output: logs.join('\n') };
    } catch (error) {
      if (script.locked) return { output: '', error: lockedText, locked: true };
      return { output: logs.join('\n'), error: reasonOf(error) + (script.ran ? '\nChanges made before this error were kept.' : ''), line: lineOf(error) };
    } finally {
      clearTimeout(timer);
      this.halt = null;
      script.ended = true;
      for (const name of Reflect.ownKeys(globalThis)) if (!known.has(name)) Reflect.deleteProperty(globalThis, name);
    }
  }

  private api(print: (text: string) => void, script: Script) {
    const { engine } = this;
    let interrupted = false;
    const guarded = <T>(call: () => T): T => {
      if (script.ended) throw new Error('The script has ended.');
      const stop = engine.stop();
      if (!stop.requested()) {
        try {
          return call();
        } catch (error) {
          if (!interrupted && !engine.interrupted()) throw error;
        }
      }
      stop.clear();
      script.ended = true;
      this.endWait();
      throw new Error(stopped);
    };
    const begin = (effect: CommandEffect) => {
      script.ran = true;
      engine.before(effect);
    };
    const result = (command: unknown) => guarded(() => {
      const text = String(command ?? '');
      if (engine.locked(text)) {
        script.locked = script.ended = true;
        this.halt?.(new Error(lockedText));
        throw new Error(lockedText);
      }
      const refused = engine.refused(text);
      if (refused) throw new Error(refused);
      begin(commandEffect(text));
      const report = engine.run(text);
      interrupted = !!report.interrupted;
      if (!interrupted) engine.after(text, report);
      if (report.stderr.trim()) print(report.stderr.trim());
      if (interrupted) throw new Error(stopped);
      return { ...report, output: stripAnsi(report.output) };
    });
    const cmd = (command: unknown) => requireComplete(result(command));
    const cmdj = (command: unknown): unknown => {
      const text = cmd(command).trim();
      return text ? parseNativeJson(text) : null;
    };
    const typed = {} as TypedCalls;
    for (const [name, call] of Object.entries(engine.calls) as [keyof TypedCalls, Call][]) {
      const edits = name === 'rename' || name === 'comment';
      Object.assign(typed, { [name]: (...args: never[]) => guarded(() => {
        if (edits) begin('analysis');
        return call(...args);
      }) });
    }
    return {
      apiVersion, cmd, cmdAt: (command: unknown, address: unknown) => cmd(`${command} @ ${placeText(address)}`), cmdj, call: cmd, callj: cmdj, result,
      log: (...values: unknown[]) => print(values.map(value => show(value)).join(' ')),
      ...typed,
    } satisfies Record<ApiName, unknown>;
  }

  // async errors outside the call would end the worker.
  private failed = (event: ErrorEvent | PromiseRejectionEvent) => {
    event.preventDefault();
    const error: unknown = 'reason' in event ? event.reason : event.error ?? event.message;
    if (this.halt) this.halt(error);
    else this.engine.late(error);
  };
}
