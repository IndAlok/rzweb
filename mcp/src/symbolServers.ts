import { readerOf } from './answerReader.js';
import { wantedDebug } from './debugMatch.js';
import { companionByteLimit } from './elfCompanion.js';
import { hexOf, isElf } from './elfNotes.js';
import type { FileBytes } from './fileBytes.js';
import { ToolError } from './toolError.js';

// the two ways to ask: debuginfod by build id, the servers for windows by name, guid and age.
export type SymbolServers = Record<'elf' | 'pdb', string>;
export const usualServers: SymbolServers = { elf: 'https://debuginfod.elfutils.org', pdb: 'https://msdl.microsoft.com/download/symbols' };

export interface DebugQuery {
  kind: keyof SymbolServers;
  id: string;
  name: string;
}

export interface FoundDebug {
  address: string;
  name: string;
  // null when the server does not tell.
  size: number | null;
}

// nothing came back, or it may not be read here.
export class NoAnswer extends ToolError {
  constructor(message: string, detail?: unknown) {
    super('unavailable', message, detail);
  }
}

// a server that sends nothing for this long is given up. some look the file up in a package first.
const patience = 90_000;

export const mebibytes = (size: number) => size < 2 ** 20 / 100 ? size + ' bytes' : (size / 2 ** 20).toFixed(size < 2 ** 20 ? 2 : 1) + ' MiB';
export const tooLarge = (size: number) => size > companionByteLimit;
export const limitNote = `RzWeb reads debug files up to ${companionByteLimit / 2 ** 20} MiB.`;

// what a symbol server has to know about a program.
export function debugQuery(program: FileBytes): DebugQuery {
  const head = program.slice(0, 5);
  const elf = isElf(head);
  if (!elf && hexOf(head.slice(0, 2)) !== '4d5a') {
    throw new ToolError('unsupported', 'Symbol servers have debug files of ELF and PE programs only. This one has another format.');
  }
  const { id, name } = wantedDebug(program);
  if (elf) {
    if (!id) throw new ToolError('not-found', 'This program has no build ID, so no server can find its debug file.');
    return { kind: 'elf', id, name: name ?? id.slice(0, 16) + '.debug' };
  }
  // . and .. are steps in an address.
  if (!id || !name || /^\.\.?$/.test(name)) throw new ToolError('not-found', 'This program names no PDB file, so no server can find one.');
  return { kind: 'pdb', id, name };
}

// the address without what is not a part of it.
export function serverAddress(text: string) {
  let url;
  try {
    url = new URL(text.trim());
  } catch { /* the same as another protocol */ }
  if (!url || !/^https?:$/.test(url.protocol)) throw new ToolError('invalid-argument', 'Enter the address of a symbol server that begins with https:// or http://.');
  if (url.username || url.password || url.search || url.hash) throw new ToolError('invalid-argument', 'The address of a symbol server has no password, ? or # in it.');
  return url.href.replace(/\/+$/, '');
}

// where a server keeps the file. some servers for windows have it as a cabinet, whose name ends with an underscore.
export function debugFilesAt(server: string, { kind, id, name }: DebugQuery) {
  const at = (file: string) => ({ name: file, address: `${server}/${encodeURIComponent(name)}/${id}/${encodeURIComponent(file)}` });
  return kind === 'elf' ? [{ name, address: `${server}/buildid/${id}/debuginfo` }] : [at(name), at(name.slice(0, -1) + '_')];
}

const hostOf = (address: string) => new URL(address).host;

// one request. alive says that something came.
async function request<Result>(address: string, signal: AbortSignal, use: (response: Response, alive: () => void) => Promise<Result>, wait = patience, get = fetch) {
  signal.throwIfAborted();
  const host = hostOf(address);
  const control = new AbortController();
  const stop = () => control.abort();
  let silent = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { silent = true; stop(); }, wait);
  };
  signal.addEventListener('abort', stop);
  alive();
  try {
    const response = await get(address, { signal: control.signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' }).catch((error: Error & { cause?: unknown }) => {
      if (error instanceof ToolError) throw error;
      const { code, message } = (error.cause ?? {}) as { code?: string; message?: string };
      throw new NoAnswer(`${host} could not be reached.`, code ?? message);
    });
    alive();
    return await use(response, alive);
  } catch (error) {
    signal.throwIfAborted();
    if (silent) throw new ToolError('unavailable', `${host} has sent nothing for ${wait / 1000} seconds. Try again later.`);
    throw error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    // ends an answer that nobody reads on.
    stop();
  }
}

function sizeOf({ headers }: Response) {
  const packed = headers.get('content-encoding');
  const size = Number(headers.get('x-debuginfod-size') ?? (packed && packed !== 'identity' ? 0 : headers.get('content-length')));
  return size > 0 ? size : null;
}

function refuseStatus(response: Response, host: string) {
  if (!response.ok) throw new ToolError('unavailable', `${host} answered with the status ${response.status}. Try again later, or ask another server.`);
}

// asks whether a server has the file and how large it is, without its content.
export async function findDebug(server: string, query: DebugQuery, signal: AbortSignal, wait?: number, get?: typeof fetch): Promise<FoundDebug> {
  const host = hostOf(server);
  for (const { name, address } of debugFilesAt(server, query)) {
    const found = await request(address, signal, async response => {
      if (response.status === 404 || response.status === 410) return null;
      refuseStatus(response, host);
      return { name, address, size: sizeOf(response) };
    }, wait, get);
    if (found) return found;
  }
  throw new ToolError('not-found', `${host} has no debug file of this build.`);
}

export async function loadDebug({ address }: FoundDebug, signal: AbortSignal, onProgress: (done: number, size: number | null) => void, wait?: number, get?: typeof fetch): Promise<Uint8Array> {
  const host = hostOf(address);
  return request(address, signal, async (response, alive) => {
    refuseStatus(response, host);
    const size = sizeOf(response);
    const pieces: Uint8Array[] = [];
    let done = 0;
    const cut = () => new ToolError('failed', `The download from ${host} was cut off after ${mebibytes(done)}${size ? ' of ' + mebibytes(size) : ''}. Try again.`);
    const refuseSize = (size: number) => {
      if (tooLarge(size)) throw new ToolError('too-large', `The file of ${host} is larger than ${companionByteLimit / 2 ** 20} MiB. ${limitNote}`);
    };
    refuseSize(size ?? 0);
    const reader = readerOf(response);
    while (reader) {
      const step = await reader.read().catch(() => { throw cut(); });
      if (step.done) break;
      alive();
      done += step.value.length;
      refuseSize(done);
      pieces.push(step.value);
      onProgress(done, size);
    }
    // not every browser reports that an answer ended too early.
    if (!done || done < (size ?? 0)) throw cut();
    const data = new Uint8Array(done);
    let at = 0;
    for (const piece of pieces) {
      data.set(piece, at);
      at += piece.length;
    }
    return data;
  }, wait, get);
}
