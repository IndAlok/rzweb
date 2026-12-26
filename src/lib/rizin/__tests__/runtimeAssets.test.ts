import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it, vi, afterEach } from 'vitest';
import { download, verifiedRuntime } from '../runtimeAssets';
import { clearCache, getCachedVersions } from '../offlineCache';
import { checkSessionExports, hasPatch, parseManifest } from '../../../../mcp/src/runtimeManifest';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const assets = { 'rizin.js': 'runtime', 'rizin.wasm': 'module' };
const manifest = JSON.stringify({
  version: '0.9.1',
  variant: 'stock',
  source: 'a'.repeat(40),
  assets: Object.fromEntries(
    Object.entries(assets).map(([name, text]) => [name, { bytes: text.length, sha256: digest(text) }]),
  ),
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it('checks the manifest before requesting either runtime asset and rejects modified bytes', async () => {
  const files = new Map(Object.entries({ ...assets, 'manifest.json': manifest }));
  const fetcher = vi.fn(
    async (url: RequestInfo | URL) => new Response(files.get(String(url).split('/').pop()!)),
  );
  await expect(verifiedRuntime('/runtime', 'b'.repeat(64), fetcher)).rejects.toThrow('The list of engine files does not match');
  expect(new Set(fetcher.mock.calls.map(([url]) => url))).toEqual(new Set(['/runtime/manifest.json']));
  const result = await verifiedRuntime('/runtime', digest(manifest), fetcher);
  expect(new TextDecoder().decode(result.wasm)).toBe('module');
  for (const [name, value] of Object.entries(assets)) {
    files.set(name, 'X'.repeat(value.length));
    await expect(verifiedRuntime('/runtime', digest(manifest), fetcher)).rejects.toThrow(name);
    files.set(name, value);
  }
  expect(() => parseManifest(manifest.replace('stock', 'other'))).toThrow();
  expect(() => checkSessionExports({})).toThrow('_rzweb_cmd');
});

it('hands out the module while its digest is still counted, and only checked bytes come back', async () => {
  const order: string[] = [];
  vi.stubGlobal('crypto', { subtle: { digest: async (_: string, data: ArrayBuffer) => {
    await new Promise(done => setTimeout(done));
    if (new TextDecoder().decode(data) === 'module') order.push('digest');
    return createHash('sha256').update(new Uint8Array(data)).digest();
  } } });
  const files: Record<string, string> = { ...assets, 'manifest.json': manifest };
  const arrived: ArrayBuffer[] = [];
  const load = (damaged: boolean) => verifiedRuntime('/runtime', digest(manifest), async (url, init) => {
    const name = String(url).split('/').pop()!;
    return new Response(damaged && name === 'rizin.wasm' && init?.cache !== 'reload' ? 'X' : files[name]);
  }, undefined, bytes => { order.push('arrived'); arrived.push(bytes); });
  expect((await load(false)).wasm).toBe(arrived[0]);
  expect(order).toEqual(['arrived', 'digest']);
  expect((await load(true)).wasm).toBe(arrived[2]);
});

it('finds a patch in packages with and without a version in its name', () => {
  const patched = (name: string) => ({ ...parseManifest(manifest), provenance: { inputs: { [`patches/${name}.patch`]: 'a' } } as never });
  expect(hasPatch(patched('header-status'), 'header-status')).toBe(true);
  expect(hasPatch(patched('rizin-0.9.1-header-status'), 'header-status')).toBe(true);
  expect(hasPatch(patched('trace-state'), 'header-status')).toBe(false);
  expect(hasPatch(parseManifest(manifest), 'header-status')).toBe(false);
});

it('replaces a damaged cached copy from the server and keeps the first error without one', async () => {
  const files: Record<string, string> = { ...assets, 'manifest.json': manifest };
  for (const damaged of Object.keys(files)) {
    let online = true;
    const request = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const name = String(url).split('/').pop()!;
      if (name !== damaged) return new Response(files[name]);
      if (init?.cache !== 'reload') return new Response('X'.repeat(files[name].length));
      return online ? new Response(files[name]) : new Response(null, { status: 503 });
    });
    const { glue, wasm } = await verifiedRuntime('/runtime', digest(manifest), request);
    expect([glue, wasm].map(bytes => new TextDecoder().decode(bytes))).toEqual(['runtime', 'module']);
    expect(request.mock.calls.filter(([, init]) => init?.cache === 'reload')).toHaveLength(1);
    online = false;
    await expect(verifiedRuntime('/runtime', digest(manifest), request)).rejects.toThrow('does not match its hash');
  }
});

it('writes every part to its place as it arrives, whatever size was announced', async () => {
  const text = 'the engine is read in parts';
  // a part that was kept for later shows the bytes of the last one.
  const answer = () => {
    const part = new Uint8Array(4);
    let at = 0;
    return { ok: true, body: { getReader: () => ({ closed: Promise.resolve(), read: async () => {
      if (at >= text.length) return { done: true, value: undefined };
      const { written } = new TextEncoder().encodeInto(text.slice(at, at + 4), part);
      at += 4;
      return { done: false, value: part.subarray(0, written) };
    } }) } } as unknown as Response;
  };
  for (const size of [undefined, 0, 5, text.length, 100])
    expect(new TextDecoder().decode(await download('/rizin.js', async () => answer(), undefined, undefined, size))).toBe(text);
});

const places = ['/first', '/second'];
const text = (bytes: ArrayBuffer) => new TextDecoder().decode(bytes);

it('asks the second place only when the first fails and checks its bytes too', async () => {
  const files: Record<string, string> = { ...assets, 'manifest.json': manifest };
  const broken = {
    gone: () => new Response(null, { status: 503 }),
    away: () => { throw new TypeError('Failed to fetch'); },
    damaged: (name: string) => new Response('X'.repeat(files[name].length)),
  };
  for (const [kind, answer] of Object.entries(broken)) {
    for (const name of Object.keys(files)) {
      const failing = new Set(['/first']);
      const request = vi.fn(async (url: RequestInfo | URL) => {
        const [, place, file] = /^(.*)\/(.*)$/.exec(String(url))!;
        return failing.has(place) && file === name ? answer(file) : new Response(files[file]);
      });
      const { glue, wasm } = await verifiedRuntime(places, digest(manifest), request);
      expect([text(glue), text(wasm)], kind + ' ' + name).toEqual(['runtime', 'module']);
      expect(request.mock.calls.some(([url]) => String(url).startsWith('/second/'))).toBe(true);
      failing.add('/second');
      const message = await verifiedRuntime(places, digest(manifest), request).catch(String);
      expect(message, kind + ' ' + name).toMatch({ gone: 'HTTP 503', away: 'Failed to fetch', damaged: /hash|size/i }[kind]!);
      failing.clear();
      request.mockClear();
      await verifiedRuntime(places, digest(manifest), request);
      expect(request.mock.calls.every(([url]) => String(url).startsWith('/first/'))).toBe(true);
    }
  }
});

it('starts the second place when the first hardly moves, and the first complete engine ends the other', async () => {
  vi.useFakeTimers();
  // the real one takes time that these timers do not know. an old phone needs a while for the module.
  vi.stubGlobal('crypto', { subtle: { digest: async (_: string, data: ArrayBuffer) => {
    if (data.byteLength > 1e6) await new Promise(done => setTimeout(done, 25_000));
    return createHash('sha256').update(new Uint8Array(data)).digest();
  } } });
  try {
    const big = { 'rizin.js': 'runtime', 'rizin.wasm': 'm'.repeat(12 * 2 ** 20) };
    const list = JSON.stringify({ ...JSON.parse(manifest), assets: Object.fromEntries(Object.entries(big)
      .map(([name, data]) => [name, { bytes: data.length, sha256: digest(data) }])) });
    const all: Record<string, string> = { ...big, 'manifest.json': list };
    // KiB of the module in each second, from each place.
    async function load(speed: Record<string, number>) {
      const calls: { place: string; name: string; signal?: AbortSignal | null }[] = [];
      const request = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const [, place, name] = /^(.*)\/(.*)$/.exec(String(url))!;
        calls.push({ place, name, signal: init?.signal });
        if (name !== 'rizin.wasm') return new Response(all[name]);
        let sent = 0;
        return new Response(new ReadableStream({
          pull: control => new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
              const part = all[name].slice(sent, sent += speed[place] * 1024);
              control.enqueue(new TextEncoder().encode(part));
              if (sent >= all[name].length) control.close();
              resolve();
            }, 1000);
            init?.signal?.addEventListener('abort', () => {
              clearTimeout(timer);
              reject(init.signal!.reason);
            });
          }),
        }));
      });
      let received = 0;
      const result = verifiedRuntime(places, digest(list), request, (bytes, total) => {
        received += bytes;
        expect(received).toBeLessThanOrEqual(total);
      });
      let done = false;
      void result.then(() => { done = true; });
      let seconds = 0;
      for (; !done && seconds < 200; seconds++) await vi.advanceTimersByTimeAsync(1000);
      const { wasm } = await result;
      expect(wasm.byteLength).toBe(big['rizin.wasm'].length);
      expect(received).toBe(big['rizin.js'].length + big['rizin.wasm'].length);
      return { calls, seconds };
    }
    const steady = await load({ '/first': 500, '/second': 1000 });
    expect(steady.calls.filter(({ place }) => place === '/second')).toEqual([]);

    const stalled = await load({ '/first': 10, '/second': 1000 });
    expect(stalled.seconds).toBeLessThan(55);
    const [left] = stalled.calls.filter(({ place, name }) => place === '/first' && name === 'rizin.wasm');
    expect(left.signal?.aborted).toBe(true);

    // the second one is worse.
    const both = await load({ '/first': 170, '/second': 10 });
    expect(both.seconds).toBeLessThan(105);
    expect(both.calls.some(({ place }) => place === '/second')).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

const current = 'rzweb-offline-' + 'c'.repeat(64);
const previous = 'rzweb-offline-' + 'a'.repeat(64);
it('keeps the active cache on failed install and verifies evicted files before replacing them', async () => {
  const handlers = new Map<string, (event: unknown) => void>();
  const stores = new Map<string, Map<string, Response>>([[previous, new Map()], ['other', new Map()]]);
  let response = 'wrong';
  const self = {
    registration: {}, clients: { claim: vi.fn() },
    addEventListener: (event: string, fn: (event: unknown) => void) => handlers.set(event, fn),
  };
  const caches = {
    keys: async () => [...stores.keys()],
    has: async (key: string) => stores.has(key),
    delete: async (key: string) => stores.delete(key),
    match: async (path: string, { cacheName }: MultiCacheQueryOptions) => stores.get(cacheName!)?.get(path)?.clone(),
    open: async (key: string) => {
      const entries = stores.get(key) ?? new Map<string, Response>();
      stores.set(key, entries);
      return {
        keys: async () => [...entries.keys()].map(path => ({ url: new URL(path, location).href })),
        put: async (path: string, data: Response) => entries.set(path, data),
        match: async (path: string) => entries.get(path)?.clone(),
        delete: async (path: string) => entries.delete(path),
      };
    },
  };
  const location = new URL('https://example.test/');
  runInNewContext(readFileSync('scripts/offline-worker.js', 'utf8'), {
    release: current,
    resources: { '/index.html': digest('correct') },
    releaseBytes: 'correct'.length,
    self,
    caches,
    crypto,
    URL,
    Response,
    Headers,
    location,
    // a compressed answer to a redirected request.
    fetch: async () => Object.defineProperty(new Response(response, {
      headers: { 'Content-Type': 'text/html', 'Content-Encoding': 'gzip', 'Content-Length': '1' },
    }), 'redirected', { value: true }),
  });
  function invoke(event: string) {
    return new Promise((resolve, reject) => {
      const take = (result: Promise<unknown>) => result.then(resolve, reject);
      handlers.get(event)!({
        waitUntil: take,
        respondWith: take,
        request: { method: 'GET', mode: 'navigate', url: location.origin + '/analyze' },
      });
    });
  }
  await expect(invoke('install')).rejects.toThrow('changed');
  expect([...stores.keys()]).toEqual([previous, 'other', 'rzweb-offline-control-v1']);
  response = 'correct';
  await invoke('install');
  await invoke('activate');
  expect([...stores.keys()]).toEqual(['other', 'rzweb-offline-control-v1', current]);
  const entries = stores.get(current)!;
  const installed = entries.get('/index.html')!;
  expect(installed.redirected).toBe(false);
  expect([...installed.headers.keys()]).toEqual(['content-type']);
  entries.delete('/index.html');
  response = 'wrong';
  await expect(invoke('fetch')).rejects.toThrow('changed');
  expect(entries.has('/index.html')).toBe(false);
  response = 'correct';
  await invoke('fetch');
  expect(await entries.get('/index.html')?.text()).toBe('correct');
});

it('lists complete runtime pairs and removes only owned offline caches', async () => {
  const stores = new Set([current, previous, 'rzweb-offline-other', 'unrelated']);
  const version = '0.9.1 stock (0123456789abcdef)';
  vi.stubGlobal('caches', {
    keys: async () => [...stores],
    delete: async (key: string) => stores.delete(key),
    match: async (path: string, options: MultiCacheQueryOptions) =>
      options.cacheName === previous && path.endsWith('.wasm')
        ? undefined
        : new Response(path === '/VERSION' ? version : 'data'),
  });
  expect(await getCachedVersions()).toEqual([version]);
  await clearCache();
  expect([...stores]).toEqual(['rzweb-offline-other', 'unrelated']);
});
