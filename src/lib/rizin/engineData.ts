import { isTooOld, tooOld, UnreadError } from '../../../mcp/src/unread';
import type { Asset } from '../../../mcp/src/runtimeManifest';
import { Sha256 } from '../../../mcp/src/sha256';
import { fills } from '../webkit';
import { hold } from './jobLock';
import { readAsset } from './runtimeAssets';

const base = import.meta.env.BASE_URL;
// shared with offline-worker.js. not part of a release, as nobody needs every processor.
export const dataCache = 'rzweb-engine-data' + (base === '/' ? '' : base);

const atOnce = 6;
const patience = 20_000;

const applying = /(?:^|[^\w.$-])(?:aaaa?|F[as])(?![\w-])/;

export const appliesSignatures = (source: string) => applying.test(source);

export interface Target { bin?: string; arch: string; bits: string; cxx: boolean }

// asm.bits follows the current instruction, but signatures are per program: thumb is 32-bit arm, pe32 is 32-bit.
export function signatureBits(arch: string, bits: string, file: { arch?: string; bits?: number; class?: string }) {
  if (file.arch !== arch || !file.bits) return bits;
  return file.class === 'PE32' || arch === 'arm' && file.bits === 16 ? '32' : String(file.bits);
}

// rizin opens c++ files only for c++ and rust.
export function signatureNames(source: string, names: string[], { bin, arch, bits, cxx }: Target) {
  const filters = [...source.matchAll(/(?:^|[^\w])Fa +([^\s;"'\\]+)/g)].map(([, filter]) => filter);
  const folder = `sigdb/${bin === 'coff' ? 'pe' : bin}/${arch}/${bits}/`;
  return names.filter(name => name.startsWith(folder) && (cxx || !name.includes('c++'))
    || filters.some(filter => name.slice('sigdb/'.length).includes(filter)));
}

type Commands = { name: string; commands: string[] };
const known = (word: string) => word.replace(/[^\w]/g, '\\$&');

// .so is linked in, .wasm a separate program for browsers without exceptions.
const endings = ['.so', '.wasm'];
const pluginFiles = (plugin: string, names: string[]) => endings.map(ending => [`plugins/${plugin}${ending}`, `plugins/${plugin}-js${ending}`])
  .find(([file]) => names.includes(file));

export function startedPlugins(source: string, plugins: readonly Commands[], names: string[]) {
  return plugins.filter(({ name, commands }) => commands.length && pluginFiles(name, names)
    && new RegExp(`(?:^|[^\\w.$-])(?:${commands.map(known).join('|')})(?![\\w-])`).test(source)).map(({ name }) => name);
}

// browsers without wasm exceptions take a throwing plugin's second file, as the loader does.
const throws = () => WebAssembly.validate(new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 1, 4, 1, 0x60, 0, 0, 13, 3, 1, 0, 0]));
export function pluginFile(plugin: string, names: string[], able = throws()) {
  const [file, second] = pluginFiles(plugin, names)!;
  return !able && names.includes(second) ? second : file;
}

// assembling commands and keystone-only processors (`.ks` suffix).
const assembling = /(?:^|[^\w.$-])(?:pae?|wa[if]?|\/a[jqt]?)(?![\w-])/;
const keystoneOnly = ['hexagon', 'ppc', 'sparc', 'sysz'];
export function startsKeystone(source: string, { arch, assembler, syntax }: Record<'arch' | 'assembler' | 'syntax', string>) {
  return assembling.test(source) && (/\.ks\b/.test(source + '\n' + assembler) || keystoneOnly.includes(arch) || arch === 'x86' && syntax === 'att'
    || keystoneOnly.some(name => new RegExp(`@a:${name}\\b`).test(source)));
}

export function retdecNames(names: string[], { bin, arch, bits, driver }: { bin?: string; arch: string; bits: string; driver: boolean }) {
  const pe = bin === 'pe';
  return [
    'cstdlib.json', ...(bin === 'elf' || bin === 'mach0' ? ['linux.json'] : []), ...(pe ? ['windows.json'] : []), ...(driver ? ['windrivers.json'] : []),
    ...(arch === 'arm' && bits !== '64' ? ['arm.json'] : []), ...(pe ? [`${arch}.ord`] : []),
  ].map(name => 'retdec/' + name).filter(name => names.includes(name));
}

// the compiler is the last part of the name.
export function ghidraNames(id: string, lists: string[], names: string[]) {
  const [, language, compiler] = /^((?:[^:]*:){3}[^:]*):?(.*)$/.exec(id) ?? [];
  if (!language) return [];
  for (const list of lists) {
    for (const [, head, body] of list.matchAll(/<language\s([^>]*)>([\s\S]*?)<\/language>/g)) {
      const read = (text: string, key: string) => new RegExp(`(?:^|\\s)${key}="([^"]*)"`).exec(text)?.[1];
      if (read(head, 'id') !== language) continue;
      const compilers = [...body.matchAll(/<compiler\s([^>]*)>/g)].map(([, text]) => text);
      const chosen = compilers.find(text => read(text, 'id') === compiler) ?? compilers.find(text => read(text, 'id') === 'default') ?? compilers[0] ?? '';
      return [read(head, 'slafile'), read(head, 'processorspec'), read(chosen, 'spec')].map(file => `ghidra/${file}`).filter(name => names.includes(name));
    }
  }
  return [];
}

// rizin reads files whole on open. known needs load before, the rest while rizin waits.
const signIn = () => new UnreadError('the network asks for a sign-in', 'Sign in to the network');
const absent = () => new UnreadError('the file is missing on this site', 'Reload the page');

function refused(status: number) {
  if (status === 404 || status === 410) return absent();
  if ([401, 403, 407, 511].includes(status)) return signIn();
  return new UnreadError(`the server answered ${status}`, 'Wait a little');
}

// a site may answer a missing file with its start page.
function wrongBytes(bytes: ArrayBuffer) {
  const start = new TextDecoder().decode(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 16384)));
  if (/^\s*<(?:!doctype html|html)/i.test(start)) return /\bid="root"/.test(start) ? absent() : signIn();
  return new UnreadError('it arrived damaged', 'Reload the page or use another connection');
}

function unreadReason(error: unknown): Error {
  if (error instanceof UnreadError) return error;
  const { message, status } = error as Error & { status?: number };
  if (status) return refused(status);
  if (error instanceof RangeError || /memory|allocation/i.test(message)) return new UnreadError('there is too little memory for it', 'Close other files and tabs');
  // fetch network errors have browser specific texts.
  return error instanceof TypeError ? new UnreadError('the server cannot be reached', 'Connect to the internet') : error as Error;
}

export class EngineData {
  private readonly ready = new Map<string, Uint8Array>();
  private readonly failures = new Map<string, Error>();
  private readonly taken = new Set<string>();
  private readonly unkept = new Map<string, Uint8Array<ArrayBuffer>>();

  constructor(private readonly places: string[], private readonly later: Record<string, Asset> = {}, private readonly request: typeof fetch = (url, init) => fetch(url, init)) {}

  get names() { return Object.keys(this.later); }

  // the engine keeps loaded plugins and processors, so only other files count as lacking.
  lacks(name: string) { return !/\.(?:so|sla|wasm)$/.test(name) || !this.taken.has(this.later[name].sha256); }

  failed(name: string) { return this.failures.has(this.later[name].sha256); }

  // the offline worker ends its downloads when this lock is free.
  async load(names: string[], stopped: () => boolean, progress: (done: number, total: number) => void) {
    const lock = globalThis.navigator?.locks && 'rzweb-load:' + crypto.randomUUID();
    return lock ? hold(lock, () => this.loadAll(names, stopped, progress, lock)) : this.loadAll(names, stopped, progress);
  }

  private async loadAll(names: string[], stopped: () => boolean, progress: (done: number, total: number) => void, lock?: string) {
    for (const [digest, { message }] of this.failures) if (!isTooOld(message)) this.failures.delete(digest);
    const waiting = names.map(name => this.later[name]).filter(({ sha256 }) => !this.ready.has(sha256) && !this.failures.has(sha256));
    const programs = new Set(names.filter(name => /\.(?:so|wasm)$/.test(name)).map(name => this.later[name].sha256));
    if (!waiting.length) return;
    const total = waiting.reduce((size, { bytes }) => size + bytes, 0);
    const own = new AbortController();
    // a stop also ends a store or stream that never answers.
    const ended = new Promise<never>((_, reject) => own.signal.addEventListener('abort', () => reject(own.signal.reason)));
    ended.catch(() => undefined);
    const within = <T>(work: Promise<T>) => Promise.race([work, ended]);
    let done = 0;
    let moved = Date.now();
    const received = (bytes: number) => {
      done += bytes;
      moved = Date.now();
      progress(Math.min(done, total), total);
    };
    const watch = setInterval(() => {
      progress(Math.min(done, total), total);
      if (stopped()) own.abort(new UnreadError('loading was stopped', ''));
      else if (Date.now() - moved > patience) own.abort(new UnreadError('the connection does not answer', 'Check the connection'));
    }, 100);
    const cache = globalThis.caches && await within(caches.open(dataCache)).catch(() => undefined);
    const fetched = new Set<string>();
    const request: typeof fetch = async (url, init) => {
      const stored = init?.cache ? undefined : await cache?.match(url).catch(() => undefined);
      if (stored) return stored;
      fetched.add(String(url).slice(-64));
      // cross origin would need the header allowed.
      const headers = new URL(String(url), location.href).origin === location.origin ? { 'X-Rzweb-Load': lock || 'page' } : undefined;
      return this.request(url, { ...init, headers, signal: own.signal });
    };
    let added = false;
    try {
      await Promise.all(Array.from({ length: atOnce }, async () => {
        for (let asset; (asset = waiting.shift());) {
          const { sha256: digest, bytes: size } = asset;
          try {
            const bytes = await within(this.first(digest, size, request, received));
            if (programs.has(digest) && !fills() && !WebAssembly.validate(bytes)) throw tooOld();
            this.ready.set(digest, new Uint8Array(bytes));
            if (cache && await within(this.keep(cache, digest, bytes, fetched.has(digest))).catch(() => false)) added = true;
          } catch (error) {
            this.failures.set(digest, unreadReason(own.signal.aborted ? own.signal.reason : error));
          }
        }
      }));
      if (cache && added) await within(this.tidy(cache)).catch(() => undefined);
    } finally {
      clearInterval(watch);
    }
  }

  private async keep(cache: Cache, digest: string, bytes: BodyInit, fetched: boolean) {
    const kept = `${this.places[0]}/${digest}`;
    // fetched despite a cached copy means it was damaged, so replace it. a full store only costs a download.
    return (fetched || !await cache.match(kept)) && cache.put(kept, new Response(bytes)).then(() => true, () => false);
  }

  private async first(digest: string, size: number, request: typeof fetch, received: (bytes: number) => void) {
    let failure: unknown;
    for (const place of this.places) {
      let arrived = new ArrayBuffer(0);
      let begun = 0;
      const counted = (bytes: number) => {
        begun += bytes;
        received(bytes);
      };
      const read = () => readAsset(place, digest, request, (_, found) => {
        if (found !== digest) throw wrongBytes(arrived);
      }, counted, size, bytes => { arrived = bytes; });
      // weak connections break mid download, and retries often succeed.
      const again = (error: unknown) => {
        if (!(error instanceof TypeError) || !begun) throw error;
        received(-begun);
        begun = 0;
        return read();
      };
      try {
        return await read().catch(again).catch(again);
      } catch (error) {
        // engine files never redirect, so tell a redirect from a lost connection.
        const moved = error instanceof TypeError && await request(`${place}/${digest}`, { redirect: 'manual', cache: 'no-store' })
          .then(({ type }) => type === 'opaqueredirect', () => false);
        failure ??= moved ? signIn() : error;
      }
    }
    throw failure;
  }

  private async tidy(cache: Cache) {
    const known = new Set(Object.values(this.later).map(({ sha256 }) => sha256));
    for (const { url } of await cache.keys()) if (!known.has(url.slice(url.lastIndexOf('/') + 1))) await cache.delete(url);
  }

  // called by the engine mid command.
  read(digest: string) {
    const ready = this.ready.get(digest);
    if (ready) {
      this.taken.add(digest);
      return ready;
    }
    const failed = this.failures.get(digest);
    if (failed) throw failed;
    let failure: Error | undefined;
    for (const place of this.places) {
      const call = new XMLHttpRequest();
      call.open('GET', `${place}/${digest}`, false);
      call.responseType = 'arraybuffer';
      try {
        call.send();
      } catch {
        failure ??= unreadReason(new TypeError());
        continue;
      }
      const bytes = new Uint8Array(call.response as ArrayBuffer ?? 0);
      if (call.status === 200 && new Sha256().update(bytes).digest() === digest) {
        this.unkept.set(digest, bytes);
        this.taken.add(digest);
        return bytes;
      }
      failure ??= call.status === 200 ? wrongBytes(bytes.buffer) : refused(call.status);
    }
    throw failure!;
  }

  async release() {
    this.ready.clear();
    const read = [...this.unkept];
    this.unkept.clear();
    const cache = read.length ? await globalThis.caches?.open(dataCache).catch(() => undefined) : undefined;
    for (const [digest, bytes] of cache ? read : []) await this.keep(cache!, digest, bytes, true).catch(() => false);
  }
}
