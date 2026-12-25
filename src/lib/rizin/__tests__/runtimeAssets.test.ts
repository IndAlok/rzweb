import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it, vi, afterEach } from 'vitest';
import { download, verifiedRuntime } from '../runtimeAssets';
import { clearCache, getCachedVersions } from '../offlineCache';
import { checkSessionExports, parseManifest } from '../../../../mcp/src/runtimeManifest';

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
  await expect(verifiedRuntime('/runtime', 'b'.repeat(64), fetcher)).rejects.toThrow('manifest mismatch');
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
    await expect(verifiedRuntime('/runtime', digest(manifest), request)).rejects.toThrow(/mismatch/);
  }
});

it('writes every part to its place as it arrives, whatever size was announced', async () => {
  const text = 'the engine is read in parts';
  // a part that was kept for later shows the bytes of the last one.
  const answer = () => {
    const part = new Uint8Array(4);
    let at = 0;
    return { ok: true, body: { getReader: () => ({ read: async () => {
      if (at >= text.length) return { done: true, value: undefined };
      const { written } = new TextEncoder().encodeInto(text.slice(at, at + 4), part);
      at += 4;
      return { done: false, value: part.subarray(0, written) };
    } }) } } as unknown as Response;
  };
  for (const size of [undefined, 0, 5, text.length, 100])
    expect(new TextDecoder().decode(await download('/rizin.js', async () => answer(), undefined, undefined, size))).toBe(text);
});

const current = 'rzweb-offline-' + 'c'.repeat(64);
const previous = 'rzweb-offline-' + 'a'.repeat(64);
it('keeps the active cache on failed install and verifies evicted files before replacing them', async () => {
  const handlers = new Map<string, (event: unknown) => void>();
  const stores = new Map<string, Map<string, Response>>([[previous, new Map()], ['other', new Map()]]);
  let response = 'wrong';
  const self = {
    clients: { claim: vi.fn() },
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
