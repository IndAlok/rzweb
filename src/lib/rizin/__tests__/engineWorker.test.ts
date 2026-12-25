import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setFlagsFromString } from 'node:v8';
import { createContext, runInContext, runInNewContext, type Context } from 'node:vm';
import { build, type Rollup } from 'vite';
import { afterAll, beforeAll, expect } from 'vitest';
import type { LoadedRuntime, RizinInbound, RizinOutbound, RizinResponse } from '../rizinProtocol';
import { fixture, runtime, withEngine } from './engine';

type Served = Record<string, Uint8Array | undefined>;
type Fetch = (name: string, init?: RequestInit, url?: string) => Response;

const read = (name: string) => new Uint8Array(readFileSync(resolve(runtime!, name)));
const bundles: Record<'pinned' | 'unpinned', string> = { pinned: '', unpinned: '' };
let files: Served;

beforeAll(async () => {
  if (!runtime) return;
  files = Object.fromEntries(['manifest.json', 'rizin.js', 'rizin.wasm'].map(name => [name, read(name)]));
  for (const kind of ['pinned', 'unpinned'] as const) {
    process.env.VITE_RIZIN_MANIFEST_SHA256 = kind === 'pinned'
      ? createHash('sha256').update(files['manifest.json']!).digest('hex') : '';
    process.env.VITE_WASM_MIRROR_URL = 'https://second.test/engine/1';
    const { output } = (await build({
      configFile: false, logLevel: 'silent', mode: 'production',
      resolve: { alias: { '@': resolve('src') } },
      build: { write: false, minify: false, lib: { entry: 'src/lib/rizin/rizin.worker.ts', formats: ['iife'], name: 'worker' } },
    }) as Rollup.RollupOutput[])[0];
    bundles[kind] = output[0].code;
  }
}, 120_000);
afterAll(() => {
  delete process.env.VITE_RIZIN_MANIFEST_SHA256;
  delete process.env.VITE_WASM_MIRROR_URL;
});

// the shipped worker in a scope that has what a classic browser worker offers.
function start(kind: keyof typeof bundles, answer: Fetch, loaded?: LoadedRuntime) {
  const messages: RizinOutbound[] = [];
  const scripts = new Map<string, Uint8Array>();
  const digested: WeakRef<ArrayBuffer>[] = [];
  let receive: (event: object) => void = () => {};
  let settle = () => {};
  const settled = new Promise<void>(done => { settle = done; });
  const scope: Context = createContext({
    console, crypto: { subtle: { digest: (name: string, data: ArrayBuffer) => {
      digested.push(new WeakRef(data));
      return crypto.subtle.digest(name, data);
    } }, getRandomValues: crypto.getRandomValues.bind(crypto), randomUUID: () => crypto.randomUUID() },
    TextDecoder, TextEncoder, Response, performance, queueMicrotask, structuredClone,
    setTimeout, clearTimeout, setInterval, clearInterval,
    WebAssembly, ArrayBuffer, Uint8Array, atob, btoa, Crypto, AbortController, AbortSignal, DOMException,
    location: { href: 'https://site.test/assets/worker.js', origin: 'https://site.test' },
    Blob: class {
      bytes: Uint8Array;
      constructor([part]: ArrayBuffer[]) { this.bytes = new Uint8Array(part).slice(); }
      async text() { return new TextDecoder().decode(this.bytes); }
    },
    URL: Object.assign(class extends URL {}, {
      createObjectURL: (blob: { bytes: Uint8Array }) => {
        scripts.set('blob:' + scripts.size, blob.bytes);
        return 'blob:' + (scripts.size - 1);
      },
      revokeObjectURL: (url: string) => scripts.delete(url),
    }),
    importScripts: (url: string) => {
      const script = scripts.get(url);
      if (!script) throw new Error('blocked the worker to load ' + url);
      runInContext(new TextDecoder().decode(script), scope);
    },
    fetch: async (url: string, init?: RequestInit) => answer(url.split('/').pop()!, init, url),
    addEventListener: (_: string, listener: typeof receive) => { receive = listener; },
    postMessage: (message: RizinOutbound) => {
      messages.push(message);
      if ('event' in message && (message.event === 'ready' || (message.event === 'progress' && message.phase === 'error'))) settle();
    },
  });
  scope.self = scope;
  runInContext(bundles[kind], scope);
  receive({ data: { control: 'init', runtime: loaded }, origin: '' });
  const send = (data: RizinInbound) => receive({ data, origin: '' });
  const reply = (id: number) => (messages as RizinResponse[]).find(message => message.id === id);
  return { scope, messages, settled, digested, send, reply };
}

const serve = (served: Served): Fetch => name => {
  const bytes = served[name];
  return bytes ? new Response(bytes.slice()) : new Response(null, { status: 404 });
};
const last = (messages: RizinOutbound[]) => messages[messages.length - 1];
const collect = () => {
  setFlagsFromString('--expose-gc');
  runInNewContext('gc')();
};

withEngine('frees the engine file once the engine runs', async () => {
  for (const kind of ['pinned', 'unpinned'] as const) {
    const { scope, messages, settled, digested } = start(kind, serve(files));
    await settled;
    expect(last(messages)).toEqual({ event: 'ready' });
    // sizes only, a failed comparison would print the buffers.
    expect([scope.Module, scope].map(owner => owner.wasmBinary?.byteLength)).toEqual([undefined, undefined]);
    await new Promise(done => setTimeout(done));
    collect();
    expect(digested.map(buffer => buffer.deref()?.byteLength ?? 0).filter(size => size > 1e6)).toEqual([]);
  }
});

withEngine('loads the engine from the second place when the first one is away', async () => {
  const asked: string[] = [];
  const away: Fetch = (name, init, url) => {
    asked.push(url!);
    return url!.startsWith('https://second.test/engine/1/') ? serve(files)(name, init) : new Response(null, { status: 503 });
  };
  const { messages, settled } = start('pinned', away);
  await settled;
  expect(last(messages)).toEqual({ event: 'ready' });
  expect(asked).toHaveLength(4);
  // an engine that nobody checks comes from one place only.
  const unpinned = start('unpinned', away);
  await unpinned.settled;
  expect(last(unpinned.messages)).toMatchObject({ phase: 'error', message: expect.stringContaining('HTTP 503') });
});

withEngine('starts a second engine from the first one without loading it again', async () => {
  const runtimes = (messages: RizinOutbound[]) => messages.flatMap(message => 'event' in message && message.event === 'runtime' ? [message.runtime] : []);
  const [pinned, unpinned] = [start('pinned', serve(files)), start('unpinned', serve(files))];
  await Promise.all([pinned.settled, unpinned.settled]);
  // nobody checked those files, and the next build has other ones.
  expect(runtimes(unpinned.messages)).toHaveLength(0);
  const [loaded] = runtimes(pinned.messages);
  const { settled, messages, digested, send, reply } = start('pinned', name => { throw new Error('fetched ' + name); }, loaded);
  await settled;
  expect(last(messages)).toEqual({ event: 'ready' });
  expect(digested).toHaveLength(0);
  for (const engine of [{ send, reply }, pinned]) {
    engine.send({ id: 1, method: 'open', file: { name: 'tiny', data: fixture('tiny') }, config: { enableCache: false, deferAnalysis: true } });
    engine.send({ id: 2, method: 'executeCommand', command: 'p8 4 @ 0x401115' });
    await expect.poll(() => engine.reply(2), { timeout: 60_000 }).toMatchObject({ ok: true, result: { output: expect.stringMatching(/^[0-9a-f]{8}\s*$/) },
      trace: { commands: expect.arrayContaining([expect.objectContaining({ command: 'p8 4 @ 0x401115', failed: false })]) } });
  }
});

withEngine('says so when the engine does not start', async () => {
  const { settled, messages } = start('pinned', serve({}), {
    script: new Blob([read('rizin.js')]), manifest: JSON.parse(new TextDecoder().decode(files['manifest.json'])),
    // no exports.
    module: new WebAssembly.Module(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0)),
  });
  await settled;
  expect(last(messages)).toMatchObject({ phase: 'error', message: expect.stringMatching(/^Could not start Rizin\. .+/) });
}, 20_000);

withEngine('reports the bytes that arrive while the engine downloads', async () => {
  for (const kind of ['pinned', 'unpinned'] as const) {
    let send!: (bytes: Uint8Array) => void, end!: () => void;
    const { messages, settled } = start(kind, name => name === 'rizin.js' ? new Response(new ReadableStream({
      start(stream) {
        send = bytes => stream.enqueue(bytes);
        end = () => stream.close();
      },
    })) : serve(files)(name));
    const glue = files['rizin.js']!;
    const half = glue.length >> 1;
    await expect.poll(() => typeof send).toBe('function');
    const reports = () => messages.flatMap(message => 'event' in message && message.event === 'progress' && message.loaded ? [message.loaded.received] : []);
    let before = reports().length;
    for (const part of [glue.subarray(0, half), glue.subarray(half)]) {
      await new Promise(done => setTimeout(done, 300));
      send(part.slice());
      await expect.poll(() => reports().length).toBeGreaterThan(before);
      before = reports().length;
    }
    end();
    await settled;
    expect(last(messages)).toEqual({ event: 'ready' });
    expect(reports()).toEqual(reports().sort((a, b) => a - b));
  }
});

withEngine('never begins a command that was taken back while it waited', async () => {
  const { settled, send, reply } = start('pinned', serve(files));
  await settled;
  const flag = new Int32Array(new SharedArrayBuffer(4096));
  send({ control: 'stopFlag', flag });
  send({ id: 1, method: 'open', file: { name: 'tiny', data: fixture('tiny') }, config: { enableCache: false, deferAnalysis: true } });
  send({ id: 2, method: 'executeCommand', command: 'CCu lost @ 0x401115' });
  send({ id: 3, method: 'executeCommand', command: 'CC. @ 0x401115; %v 41+1' });
  Atomics.store(flag, 2, 2);
  await expect.poll(() => reply(3), { timeout: 60_000 })
    .toMatchObject({ ok: true, result: { output: expect.stringMatching(/^\s*0x2a\s*$/) } });
  expect(reply(2)).toEqual({ id: 2, ok: false, error: 'Stopped before it started.' });
  expect([...flag.slice(1, 4)]).toEqual([-1, -2, -3]);
});

withEngine('says when the work has ended and only lists are left to read', async () => {
  const { messages, settled, send, reply } = start('pinned', serve(files));
  await settled;
  send({ id: 1, method: 'open', file: { name: 'tiny', data: fixture('tiny') }, config: { enableCache: false, deferAnalysis: true } });
  send({ id: 2, method: 'executeCommand', command: 'aa' });
  send({ id: 3, method: 'startAnalysis' });
  send({ id: 4, method: 'runScript', source: "await rz.rename('main', 'start'); await rz.rename('start', 'main');", language: 'js' });
  await expect.poll(() => reply(4), { timeout: 60_000 }).toMatchObject({ ok: true });
  expect(reply(4)).not.toHaveProperty('result.error', expect.any(String));
  const order = messages.map(message => 'event' in message ? message.event : 'id' in message && message.id);
  const during = (id: number) => order.slice(order.indexOf(id - 1) + 1, order.indexOf(id))
    .filter(event => event === 'ended' || event === 'analysisChanged');
  const end = ['ended', 'analysisChanged'];
  // the analysis tells once more when it is saved.
  expect([2, 3, 4].map(during)).toEqual([end, [...end, 'analysisChanged'], end]);
});

withEngine('refuses engine files that do not belong together', async () => {
  for (const name of ['rizin.js', 'rizin.wasm']) {
    const other = files[name]!.slice();
    other[other.length - 1] ^= 1;
    const { messages, settled } = start('pinned', serve({ ...files, [name]: other }));
    await settled;
    expect(last(messages)).toMatchObject({ phase: 'error', message: expect.stringContaining('mismatch: ' + name) });
  }
});
