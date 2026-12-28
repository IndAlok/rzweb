import { accessNames, apiNames, apiVersion, scriptApi, show, type Access, type ApiName } from './rizin/scriptApi';
import { compiled } from './compiled';
import { lineOf } from './scriptLine';
import { address64 } from './rizin/mappedPage';
import type { Column } from './rizin/tableData';

export interface Extension {
  name: string;
  version: string;
  kind: 'panel' | 'exporter';
  access: Access[];
  seconds: number;
  megabytes: number;
}

type Row = Record<string, string | number | null>;
type ExtensionResult = { columns: Column<Row>[]; rows: Row[] } | { name: string; content: Uint8Array };
export type TitledResult = ExtensionResult & { title: string; version: string };

const header = ['extension', 'version', 'api', 'kind', 'access', 'seconds', 'megabytes'];
const limits = { seconds: { usual: 10, most: 60 }, megabytes: { usual: 4, most: 64 } };
const MOST_COLUMNS = 100;
const access = Object.keys(accessNames) as Access[];

function headerLines(source: string) {
  const [comments] = /^(?:\s*\/\/.*)*/.exec(source)!;
  return [...comments.matchAll(/^[^\S\n]*\/\/\s*@(\w+)(.*)$/gm)].map(([, key, value]) => [key, value.trim()]);
}

const higher = (key: keyof typeof limits, value: number) =>
  value < limits[key].most ? ` Its line with @${key} can allow up to ${limits[key].most}.` : '';

export const duration = (seconds: number) => seconds + (seconds === 1 ? ' second' : ' seconds');

export const isExtension = (source: string) => headerLines(source).some(([key]) => key === 'extension');

export function readHeader(source: string): Extension {
  const given = new Map<string, string>();
  for (const [key, value] of headerLines(source)) {
    if (!header.includes(key)) throw new Error(`Unknown header line @${key}. Use ${header.map(name => '@' + name).join(', ')}.`);
    if (given.has(key)) throw new Error(`The header has two lines with @${key}.`);
    given.set(key, value);
  }
  const text = (key: string, most: number) => {
    const value = given.get(key) ?? '';
    if (value.length > most || !/^\P{C}+$/u.test(value)) throw new Error(`Write 1 to ${most} visible characters after @${key}.`);
    return value;
  };
  const limit = (key: keyof typeof limits) => {
    const { usual, most } = limits[key];
    const value = Number(given.get(key) ?? usual);
    if (!Number.isInteger(value) || value < 1 || value > most) throw new Error(`Write a number from 1 to ${most} after @${key}.`);
    return value;
  };
  const name = text('extension', 60);
  if (text('api', 9) !== String(apiVersion))
    throw new Error(`This extension needs version ${given.get('api')} of the script calls. This app has version ${apiVersion}.`);
  const kind = given.get('kind');
  if (kind !== 'panel' && kind !== 'exporter') throw new Error('Write panel or exporter after @kind.');
  const asked = new Set((given.get('access') ?? '').split(/[\s,]+/).filter(Boolean));
  for (const item of asked) {
    if (!(access as string[]).includes(item)) throw new Error(`There is no access named ${item}. Choose from ${access.join(', ')}.`);
  }
  return {
    name, version: text('version', 20), kind, access: access.filter(item => asked.has(item)),
    seconds: limit('seconds'), megabytes: limit('megabytes'),
  };
}

function refusal({ access }: Extension, name: ApiName) {
  const needed = scriptApi[name].access;
  if (needed === 'commands') return `Extensions have no rz.${name}. Use the calls that return records.`;
  return needed === 'any' || access.includes(needed) ? null : `This extension has no access to ${needed}. Add it to the line with @access.`;
}

const kinds = ['address', 'file', 'number', 'text'];

// tables drop non-integers from integer columns.
function checkCell(value: string | number | null, { title, kind }: { title: string; kind?: string }, row: number) {
  if (value !== null && value !== '' && kind !== undefined && kind !== 'text' && address64(value) === null)
    throw new Error(`Row ${row} has ${value} under “${title}”. A column of kind ${kind} takes whole numbers from 0, or hex like 0x401000.`);
  return value;
}

function readPanel({ columns, rows }: { columns?: unknown; rows?: unknown }): ExtensionResult {
  if (!Array.isArray(columns) || !columns.length || !Array.isArray(rows) || !rows.every(Array.isArray))
    throw new Error('A panel returns { columns, rows }, with a title for each column and a list of values for each row.');
  if (columns.length > MOST_COLUMNS) throw new Error(`A panel can have up to ${MOST_COLUMNS} columns.`);
  const titles = columns.map((column: unknown) => {
    const { title, kind } = (typeof column === 'string' ? { title: column } : Object(column)) as { title: unknown; kind?: string };
    if (typeof title !== 'string' || !title || (kind !== undefined && !kinds.includes(kind)))
      throw new Error(`A column is a title, or { title, kind } where kind is ${kinds.join(', ')}.`);
    return { title, kind: kind as Column<Row>['kind'] };
  });
  if (new Set(titles.map(({ title }) => title)).size < titles.length) throw new Error('Two columns have the same title.');
  const cell = (value: unknown) => value == null || typeof value === 'number' || typeof value === 'string' ? value ?? null : show(value);
  return {
    columns: titles.map(({ title, kind }) => ({ title, kind, value: row => row[title] })),
    rows: rows.map((row: unknown[], r) => Object.fromEntries(titles.map((column, i) => [column.title, checkCell(cell(row[i]), column, r + 1)]))),
  };
}

function readFile({ name, content }: { name?: unknown; content?: unknown }): ExtensionResult {
  if (typeof name !== 'string' || !name.trim() || !(typeof content === 'string' || content instanceof Uint8Array))
    throw new Error('An exporter returns { name, content }, where content is text or a Uint8Array.');
  return { name: name.replace(/([\\/:*?"<>|\p{C}]+)|[\u{10000}-\u{10ffff}]/gu, (whole, wrong) => wrong ? '_' : whole), content: typeof content === 'string' ? new TextEncoder().encode(content) : content };
}

export const readResult = (kind: Extension['kind'], value: unknown) => kind === 'panel' ? readPanel(Object(value)) : readFile(Object(value));

interface Start {
  source: string;
  names: string[];
  apiVersion: number;
  mostPrints: number;
}

export class ExtensionFailed extends Error {
  constructor(message: string, readonly line?: number) { super(message); }
}

// sent to the worker as text, so it must use nothing from outside.
function sandbox(failedLine: typeof lineOf) {
  // webkit shares one cache among origin-less workers, including nested ones, so remove it.
  for (let scope: object | null = self; scope; scope = Object.getPrototypeOf(scope)) {
    for (const name of ['caches', 'Worker']) Reflect.deleteProperty(scope, name);
  }
  self.onmessage = async ({ data: { source, names, apiVersion, mostPrints }, ports: [port] }: MessageEvent<Start>) => {
    const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (reason: string) => void }>();
    let last = 0;
    let idle = () => {};
    const turn = () => new Promise(done => setTimeout(done));
    let prints = 0;
    // throttled, or an endless loop outpaces the page and can't be stopped.
    const log = (...values: unknown[]) => {
      if (++prints > mostPrints) throw new Error(`It printed more than ${mostPrints} times. Print several lines at once, or return them as a table or a file.`);
      port.postMessage({ log: values });
    };
    const fail = (error: unknown) => port.postMessage({ error: error instanceof Error ? error.message : String(error), line: failedLine(error) });
    const calls = names.map(name => [name, (...args: unknown[]) => new Promise((resolve, reject) => {
      const refused = new Error();
      port.postMessage({ id: ++last, name, args });
      waiting.set(last, { resolve, reject: reason => reject(Object.assign(refused, { message: reason })) });
    })]);
    port.onmessage = ({ data: { id, value, error } }: MessageEvent<{ id: number; value?: unknown; error?: string }>) => {
      const call = waiting.get(id);
      waiting.delete(id);
      if (error === undefined) call?.resolve(value);
      else call?.reject(error);
      if (!waiting.size) idle();
    };
    self.addEventListener('error', event => fail(event.error ?? event.message));
    self.addEventListener('unhandledrejection', event => fail(event.reason));
    port.postMessage({ started: true });
    try {
      const AsyncFunction = (async () => {}).constructor as new (...args: string[]) => (...args: unknown[]) => Promise<unknown>;
      const run = new AsyncFunction('rz', 'console', `"use strict";\n${source}`);
      const value = await run({ ...Object.fromEntries(calls), apiVersion, log }, { log, info: log, warn: log, error: log });
      do {
        if (waiting.size) await new Promise<void>(resolve => { idle = resolve; });
        // unhandled rejections are reported between timers.
        await turn();
        await turn();
      } while (waiting.size);
      port.postMessage({ value });
    } catch (error) {
      fail(error);
    }
  };
}

// webkit starts no blob worker here.
export const frameSource = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; child-src data:; worker-src data:">
<script>onmessage = ({ data, ports }) => new Worker('data:text/javascript,' + encodeURIComponent(data.worker)).postMessage(data.start, ports)</script>`;

export interface Edit {
  kind: 'function' | 'comment';
  address: string;
  value: string;
}

interface Host {
  call: (name: ApiName, args: unknown[]) => Promise<unknown>;
  logs: string[];
  signal: AbortSignal;
}

const MOST_CALLS = 1000;
const MOST_PRINTS = 10000;
const START_SECONDS = 30;

// runs in a frame without origin, network or storage, removed on return.
export async function runExtension(extension: Extension, source: string, { call, logs, signal }: Host) {
  const { seconds, megabytes, kind } = extension;
  // the frame inherits the page's csp and couldn't report a refusal, so check here.
  compiled(() => new Function(''), 'extensions');
  const { port1: port, port2 } = new MessageChannel();
  const frame = document.createElement('iframe');
  const edits: Edit[] = [];
  let written = 0;
  let running = false;
  let ended = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // serial, so a stop leaves no call in the engine.
  let queue = Promise.resolve();
  let open = 0;
  const count = (size: number) => {
    written += size;
    if (written > megabytes * 2 ** 20) throw new Error(`The extension was stopped. Its output is larger than ${megabytes} MiB.${higher('megabytes', megabytes)}`);
  };
  const answer = async (name: ApiName, args: unknown[]) => {
    const reason = apiNames.includes(name) ? refusal(extension, name) : `Extensions have no rz.${name}.`;
    if (reason) throw new Error(reason);
    const value = await call(name, args);
    if (scriptApi[name].access === 'edits') edits.push(value as Edit);
    return value;
  };
  const read = (value: unknown) => {
    const result = readResult(kind, value);
    count('content' in result ? result.content.length : JSON.stringify(result.rows).length);
    return result;
  };
  try {
    const result = await new Promise<ExtensionResult>((resolve, reject) => {
      const limit = (time: number, reason: string) => {
        clearTimeout(timer);
        timer = setTimeout(() => reject(new Error(reason)), time * 1000);
      };
      const receive = ({ started, id, name, args, log: values, error, line, value }: Record<string, unknown>) => {
        if (started) {
          if (!running) limit(seconds, `The extension was stopped. It ran longer than ${duration(seconds)}.${higher('seconds', seconds)}`);
          running = true;
        } else if (Array.isArray(values)) {
          const text = values.map(value => show(value)).join(' ');
          count(text.length + 1);
          logs.push(text);
        } else if (id !== undefined) {
          if (++open > MOST_CALLS) throw new Error(`The extension was stopped. It made more than ${MOST_CALLS} calls at once.`);
          queue = queue.then(() => ended ? undefined : answer(name as ApiName, Array.isArray(args) ? args : []))
            .then(value => port.postMessage({ id, value }), (reason: Error) => port.postMessage({ id, error: reason.message }))
            .finally(() => { open--; });
        } else if (error !== undefined) reject(new ExtensionFailed(String(error), Number.isSafeInteger(line) ? line as number : undefined));
        else resolve(read(value));
      };
      port.onmessage = ({ data }) => {
        try {
          receive(Object(data));
        } catch (error) {
          reject(error);
        }
      };
      signal.addEventListener('abort', () => reject(new Error('The extension was stopped.')));
      limit(START_SECONDS, 'The browser did not start the extension.');
      frame.sandbox.add('allow-scripts');
      frame.hidden = true;
      frame.srcdoc = frameSource;
      const start: Start = { source, names: apiNames, apiVersion, mostPrints: MOST_PRINTS };
      frame.onload = () => frame.contentWindow!.postMessage({ worker: `(${sandbox})(${lineOf})`, start }, '*', [port2]);
      document.body.append(frame);
    });
    return { result, edits };
  } finally {
    ended = true;
    clearTimeout(timer);
    port.close();
    frame.remove();
  }
}

// edits run as one trusted script, listed and undone together.
export const editScript = ({ name, version }: Extension, edits: Edit[]) => [
  `// ${name} ${version}`,
  ...edits.map(({ kind, address, value }) => `rz.${kind === 'function' ? 'rename' : 'comment'}(${JSON.stringify(address)}, ${JSON.stringify(value)});`),
].join('\n');
