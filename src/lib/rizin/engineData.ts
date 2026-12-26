import type { Asset } from '../../../mcp/src/runtimeManifest';
import { Sha256 } from '../../../mcp/src/sha256';
import { readAsset } from './runtimeAssets';

const base = import.meta.env.BASE_URL;
// offline-worker.js answers from the same cache. it is no part of a release, because nobody needs the files of every processor.
export const dataCache = 'rzweb-engine-data' + (base === '/' ? '' : base);

const atOnce = 6;
const patience = 20_000;

// the commands that apply signatures.
const applying = /(?:^|[^\w.$-])(?:aaaa?|F[as])(?![\w-])/;

export const appliesSignatures = (source: string) => applying.test(source);

export interface Target { bin?: string; arch: string; bits: string; cxx: boolean }

// the files that rizin will open for these commands. it reads those for c++ only for c++ and rust.
export function signatureNames(source: string, names: string[], { bin, arch, bits, cxx }: Target) {
  const filters = [...source.matchAll(/(?:^|[^\w])Fa +([^\s;"'\\]+)/g)].map(([, filter]) => filter);
  const folder = `sigdb/${bin === 'coff' ? 'pe' : bin}/${arch}/${bits}/`;
  return names.filter(name => name.startsWith(folder) && (cxx || !name.includes('c++'))
    || filters.some(filter => name.slice('sigdb/'.length).includes(filter)));
}

// rizin reads a file at once when it opens it. what a command needs is loaded before, anything else while rizin waits.
export class EngineData {
  private readonly ready = new Map<string, Uint8Array>();
  private readonly failures = new Map<string, string>();

  constructor(private readonly places: string[], private readonly later: Record<string, Asset> = {}, private readonly request: typeof fetch = (url, init) => fetch(url, init)) {}

  get names() { return Object.keys(this.later); }

  async load(names: string[], stopped: () => boolean, progress: (done: number, total: number) => void) {
    this.failures.clear();
    const waiting = names.map(name => this.later[name]).filter(({ sha256 }) => !this.ready.has(sha256));
    if (!waiting.length) return;
    const total = waiting.reduce((size, { bytes }) => size + bytes, 0);
    const own = new AbortController();
    let done = 0;
    let moved = Date.now();
    const received = (bytes: number) => {
      done += bytes;
      moved = Date.now();
      progress(Math.min(done, total), total);
    };
    const watch = setInterval(() => {
      if (stopped()) own.abort(new Error('stopped'));
      else if (Date.now() - moved > patience) own.abort(new Error('the connection does not answer'));
    }, 100);
    const cache = await globalThis.caches?.open(dataCache).catch(() => undefined);
    const request: typeof fetch = async (url, init) =>
      (init?.cache ? undefined : await cache?.match(url).catch(() => undefined)) ?? this.request(url, { ...init, signal: own.signal });
    let added = false;
    try {
      await Promise.all(Array.from({ length: atOnce }, async () => {
        for (let asset; (asset = waiting.shift());) {
          const { sha256: digest, bytes: size } = asset;
          try {
            const bytes = await this.first(digest, size, request, received);
            this.ready.set(digest, new Uint8Array(bytes));
            const kept = `${this.places[0]}/${digest}`;
            if (cache && !await cache.match(kept)) {
              // a full store costs only the next download.
              await cache.put(kept, new Response(bytes)).then(() => { added = true; }, () => undefined);
            }
          } catch (error) {
            this.failures.set(digest, own.signal.aborted ? own.signal.reason.message
              // browsers have words of their own for a request that did not arrive.
              : error instanceof TypeError ? 'the server cannot be reached' : (error as Error).message);
          }
        }
      }));
    } finally {
      clearInterval(watch);
    }
    if (cache && added) await this.tidy(cache).catch(() => undefined);
  }

  private async first(digest: string, size: number, request: typeof fetch, received: (bytes: number) => void) {
    let failure: unknown;
    for (const place of this.places) {
      try {
        return await readAsset(place, digest, request, (_, found) => {
          if (found !== digest) throw new Error('it arrived damaged');
        }, received, size);
      } catch (error) {
        failure ??= error;
      }
    }
    throw failure;
  }

  // another engine has other files.
  private async tidy(cache: Cache) {
    const known = new Set(Object.values(this.later).map(({ sha256 }) => sha256));
    for (const { url } of await cache.keys()) if (!known.has(url.slice(url.lastIndexOf('/') + 1))) await cache.delete(url);
  }

  // called by the engine in the middle of a command.
  read(digest: string) {
    const ready = this.ready.get(digest);
    if (ready) return ready;
    const failed = this.failures.get(digest);
    if (failed) throw new Error(failed);
    let failure = '';
    for (const place of this.places) {
      const call = new XMLHttpRequest();
      call.open('GET', `${place}/${digest}`, false);
      call.responseType = 'arraybuffer';
      try {
        call.send();
      } catch {
        failure ||= 'the server cannot be reached';
        continue;
      }
      const bytes = new Uint8Array(call.response as ArrayBuffer ?? 0);
      if (call.status === 200 && new Sha256().update(bytes).digest() === digest) return bytes;
      failure ||= call.status === 200 ? 'it arrived damaged' : `the server answered ${call.status}`;
    }
    throw new Error(failure);
  }

  release() { this.ready.clear(); }
}
