import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setFlagsFromString } from 'node:v8';
import { createContext, runInContext, runInNewContext, type Context } from 'node:vm';
import { build, type Rollup } from 'vite';
import { afterAll, afterEach, beforeAll, expect, vi } from 'vitest';
import { hasUnsavedWork } from '../closing';
import { RizinInstance } from '../RizinInstance';
import { createRizinWorker } from '../RizinLoader';
import type { LoadedRuntime, RizinInbound, RizinOutbound, RizinResponse } from '../rizinProtocol';
import toolPath from '../tools.worker.ts?worker&url';
import { fixture, runtime, withEngine } from './engine';

vi.mock('../RizinLoader', () => ({ createRizinWorker: vi.fn() }));
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

type Served = Record<string, Uint8Array | undefined>;
type Fetch = (name: string, init?: RequestInit, url?: string) => Response;

const read = (name: string) => new Uint8Array(readFileSync(resolve(runtime!, name)));
const bundles: Record<'pinned' | 'unpinned', string> = { pinned: '', unpinned: '' };
let tools = '';
let files: Served;

beforeAll(async () => {
  if (!runtime) return;
  files = Object.fromEntries(['manifest.json', 'rizin.js', 'rizin.wasm'].map(name => [name, read(name)]));
  const bundle = async (entry: string, name: string) => ((await build({
    configFile: false, logLevel: 'silent', mode: 'production',
    resolve: { alias: { '@': resolve('src') } },
    define: { 'import.meta.env.PROD': 'true' },
    build: { write: false, minify: false, lib: { entry, formats: ['iife'], name } },
  }) as Rollup.RollupOutput[])[0]).output[0].code;
  tools = await bundle('src/lib/rizin/tools.worker.ts', 'tools');
  for (const kind of ['pinned', 'unpinned'] as const) {
    process.env.VITE_RIZIN_MANIFEST_SHA256 = kind === 'pinned'
      ? createHash('sha256').update(files['manifest.json']!).digest('hex') : '';
    process.env.VITE_WASM_MIRROR_URL = 'https://second.test/engine/1';
    bundles[kind] = await bundle('src/lib/rizin/rizin.worker.ts', 'worker');
  }
}, 120_000);
afterAll(() => {
  delete process.env.VITE_RIZIN_MANIFEST_SHA256;
  delete process.env.VITE_WASM_MIRROR_URL;
});

function start(kind: keyof typeof bundles, answer: Fetch, loaded?: LoadedRuntime, caches?: Pick<CacheStorage, 'match'>) {
  const messages: RizinOutbound[] = [];
  const heard = new Set<(message: RizinOutbound) => void>();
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
    Blob: class extends Blob {
      content: Uint8Array;
      constructor([part]: ArrayBuffer[]) {
        super([part]);
        this.content = new Uint8Array(part).slice();
      }
    },
    URL: Object.assign(class extends URL {}, {
      createObjectURL: (blob: { content?: Uint8Array }) => {
        scripts.set('blob:' + scripts.size, blob.content ?? new TextEncoder().encode(tools));
        return 'blob:' + (scripts.size - 1);
      },
      revokeObjectURL: (url: string) => scripts.delete(url),
    }),
    importScripts: (url: string) => {
      const script = scripts.get(url);
      if (!script) throw new Error('blocked the worker to load ' + url);
      runInContext(new TextDecoder().decode(script), scope);
    },
    caches, fetch: async (url: string, init?: RequestInit) => answer(url.split('/').pop()!, init, url),
    addEventListener: (_: string, listener: typeof receive) => { receive = listener; },
    postMessage: (message: RizinOutbound) => {
      messages.push(message);
      heard.forEach(listener => listener(message));
      if ('event' in message && (message.event === 'ready' || (message.event === 'progress' && message.phase === 'error'))) settle();
    },
  });
  scope.self = scope;
  runInContext(bundles[kind], scope);
  receive({ data: { control: 'init', runtime: loaded }, origin: '' });
  const send = (data: RizinInbound) => receive({ data, origin: '' });
  const reply = (id: number) => (messages as RizinResponse[]).find(message => message.id === id);
  return { scope, messages, heard, settled, digested, send, reply };
}

async function startWorker() {
  const { messages, heard, settled, send } = start('pinned', serve(files));
  await settled;
  expect(last(messages)).toEqual({ event: 'ready' });
  return {
    addEventListener: (type: string, listener: (event: { data: RizinOutbound }) => void) => {
      if (type === 'message') heard.add(message => listener({ data: structuredClone(message) }));
    },
    removeEventListener: () => {},
    postMessage: (message: RizinInbound) => send(structuredClone(message)),
    terminate: () => heard.clear(),
  } as unknown as Worker;
}

async function openTiny(isolated = true) {
  vi.stubGlobal('crossOriginIsolated', isolated);
  vi.stubEnv('PROD', true);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(tools)));
  vi.mocked(createRizinWorker).mockImplementation(startWorker);
  const tab = new RizinInstance(await startWorker());
  await tab.open({ name: 'tiny', data: fixture('tiny') }, { enableCache: false, deferAnalysis: true });
  const call = async (name: string, args?: Record<string, unknown>, signal?: AbortSignal) => {
    const { content: [content], isError = false } = await tab.callTool(name, args, signal);
    const text = content.type === 'text' ? content.text : '';
    return { isError, ...text.startsWith('{') ? JSON.parse(text) : { text } };
  };
  return { tab, call };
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
    // compare sizes only, as a failure would print the buffers.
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
  const unpinned = start('unpinned', away);
  await unpinned.settled;
  expect(last(unpinned.messages)).toMatchObject({ phase: 'error', message: expect.stringContaining('HTTP 503') });
});

withEngine('finds the engine in the offline copy when the service worker does not answer', async () => {
  const asked: (string | undefined)[] = [];
  let kept = files;
  const caches = { match: async (url: string) => serve(kept)(url.split('/').pop()!) } as Pick<CacheStorage, 'match'>;
  const first = start('pinned', () => new Response(null, { status: 503 }), undefined, caches);
  await first.settled;
  expect(last(first.messages)).toEqual({ event: 'ready' });
  kept = { ...files, 'manifest.json': new Uint8Array(4) };
  const second = start('pinned', (name, init) => { asked.push(init?.cache); return serve(files)(name); }, undefined, caches);
  await second.settled;
  expect(last(second.messages)).toEqual({ event: 'ready' });
  expect(asked).toEqual(['reload']);
  const third = start('pinned', serve(files), undefined, { match: () => Promise.reject(new DOMException('no', 'SecurityError')) });
  await third.settled;
  expect(last(third.messages)).toEqual({ event: 'ready' });
});

withEngine('starts a second engine from the first one without loading it again', async () => {
  const runtimes = (messages: RizinOutbound[]) => messages.flatMap(message => 'event' in message && message.event === 'runtime' ? [message.runtime] : []);
  const [pinned, unpinned] = [start('pinned', serve(files)), start('unpinned', serve(files))];
  await Promise.all([pinned.settled, unpinned.settled]);
  // unpinned files are unchecked and change with the next build, so never shared.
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
    script: Object.assign(new Blob([read('rizin.js')]), { content: read('rizin.js') }), manifest: JSON.parse(new TextDecoder().decode(files['manifest.json'])),
    module: new WebAssembly.Module(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0)),
  });
  await settled;
  expect(last(messages)).toMatchObject({ phase: 'error', message: expect.stringMatching(/^Could not start Rizin\. .+/) });
}, 20_000);

withEngine('says what to close when there is no memory for the engine', async () => {
  // firefox throws a string, chrome an error.
  for (const reason of ['out of memory', new RangeError('WebAssembly.instantiate(): Out of memory: Cannot allocate Wasm memory for new instance')]) {
    vi.spyOn(WebAssembly, 'instantiate').mockRejectedValueOnce(reason);
    const { settled, messages } = start('pinned', serve(files));
    await settled;
    expect(last(messages)).toMatchObject({ phase: 'error', message: 'Could not start Rizin. There is too little memory for it. Close other files and tabs, then try again.' });
  }
}, 60_000);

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
  expect([2, 3, 4].map(during)).toEqual([end, [...end, 'analysisChanged'], end]);
});

withEngine('refuses engine files that do not belong together', async () => {
  for (const name of ['rizin.js', 'rizin.wasm']) {
    const other = files[name]!.slice();
    other[other.length - 1] ^= 1;
    const { messages, settled } = start('pinned', serve({ ...files, [name]: other }));
    await settled;
    expect(last(messages)).toMatchObject({ phase: 'error', message: expect.stringContaining(`The engine file ${name} does not match its hash.`) });
  }
});

withEngine('answers the tools through the worker of a tab', async () => {
  const { tab, call } = await openTiny();
  vi.mocked(fetch).mockResolvedValueOnce(new Response('', { status: 503 }));
  await expect(tab.listTools()).rejects.toThrow('Could not load the tools for this tab. Check the connection and try again. The server answered 503.');
  const listed = await tab.listTools();
  expect(vi.mocked(fetch).mock.calls).toEqual([[toolPath], [toolPath]]);
  expect(listed.find(({ name }) => name === 'list_functions')).toMatchObject({ effect: 'reads', inputSchema: { type: 'object' } });
  expect(await call('read_bytes', { space: 'mapped', address: '0x401115', length: 4 })).toMatchObject({ isError: false });
  expect(await call('analysis_start', { depth: 1 })).toMatchObject({ isError: false, depth: 1, cancelled: false });
  const names = () => tab.analysis!.functions.map(row => (row as { name: string }).name);
  expect(names()).toContain('main');

  const before = vi.mocked(createRizinWorker).mock.calls.length;
  expect(await call('evaluate_instructions', { address: '0x401115', steps: 2 })).toMatchObject({ isError: false });
  expect(vi.mocked(createRizinWorker).mock.calls.length).toBe(before + 1);

  expect(await call('rename_function', { address: '0x401115', name: 'begin' })).toMatchObject({ isError: false });
  expect(names()).toContain('begin');
  expect(await call('context_list')).toMatchObject({ isError: true });
  const reading = tab.callTool('binary_info');
  // sent before the next event, so no answer can come first.
  for (let turn = 0; turn < 100 && !tab.waiting.length; turn++) await Promise.resolve();
  expect(tab.waiting).toEqual(['readTool']);
  expect(hasUnsavedWork(tab)).toBe(false);
  await reading;
  expect(tab.waiting).toEqual([]);
  tab.discard();
});

withEngine('stops the analysis of a tool', async () => {
  for (const isolated of [true, false]) {
    for (const way of ['abort', 'cancel']) {
      const { tab, call } = await openTiny(isolated);
      const stop = new AbortController();
      let cancel: Promise<unknown> | undefined;
      tab.onJob(({ status }) => {
        if (status !== 'analyzing') return;
        if (way === 'abort') stop.abort();
        else cancel ??= call('analysis_cancel');
      });
      expect(await call('analysis_start', { depth: 3 }, stop.signal), `${way} ${isolated}`).toMatchObject({ isError: false, cancelled: true });
      if (way === 'cancel') expect(await cancel).toMatchObject({ isError: false });
      expect(await call('analysis_status')).toMatchObject({ isError: false, job: 'idle' });
      expect(await call('analysis_start', { depth: 1 })).toMatchObject({ isError: false, depth: 1, cancelled: false });
      tab.discard();
    }
  }
});
