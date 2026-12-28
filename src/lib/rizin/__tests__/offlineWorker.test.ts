import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, expect, it, vi } from 'vitest';
import { clearCache, installOffline, offlineFailure } from '../offlineCache';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const origin = 'https://example.test';
const control = 'rzweb-offline-control-v1';
const pathOf = (key: RequestInfo | URL) => new URL(typeof key === 'object' && 'url' in key ? key.url : key, origin).pathname;

class Storage {
  stores = new Map<string, Map<string, { bytes: Uint8Array; headers: Headers }>>();
  limit = Infinity;
  get usage() {
    return [...this.stores.values()].flatMap(store => [...store.values()]).reduce((sum, { bytes }) => sum + bytes.length, 0);
  }
  keys = async () => [...this.stores.keys()];
  has = async (name: string) => this.stores.has(name);
  delete = async (name: string) => this.stores.delete(name);
  match = async (key: RequestInfo, { cacheName }: MultiCacheQueryOptions) => {
    const entry = this.stores.get(cacheName!)?.get(pathOf(key));
    return entry && new Response(entry.bytes.slice(), { headers: entry.headers });
  };
  open = async (name: string) => {
    if (!this.stores.has(name)) this.stores.set(name, new Map());
    const store = this.stores.get(name)!;
    return {
      keys: async () => [...store.keys()].map(path => ({ url: origin + path })),
      match: async (key: RequestInfo) => this.match(key, { cacheName: name }),
      delete: async (key: RequestInfo) => store.delete(pathOf(key)),
      put: async (key: RequestInfo, response: Response) => {
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (this.usage + bytes.length > this.limit) throw new DOMException('Quota exceeded.', 'QuotaExceededError');
        store.set(pathOf(key), { bytes, headers: response.headers });
      },
    };
  };
  names = (name: string) => [...this.stores.get(name)?.keys() ?? []].sort();
}

function site(version: string, base = '/') {
  const files: Record<string, string> = {
    [base + 'VERSION']: version, [base + 'assets/app.js']: version + ' app'.repeat(20), [base + 'index.html']: version + ' shell',
    [`${base}runtime/${version}/rizin.wasm`]: version + ' engine'.repeat(100),
  };
  const resources = Object.fromEntries(Object.entries(files).map(([path, text]) => [path, digest(text)]));
  return {
    base, files, resources, release: 'rzweb-offline-' + digest(version) + (base === '/' ? '' : base),
    bytes: Object.values(files).reduce((sum, text) => sum + text.length, 0),
  };
}
type Site = ReturnType<typeof site>;

// old browsers lack Response.json() and Object.hasOwn().
class OldResponse extends Response {}
Object.defineProperty(OldResponse, 'json', { value: undefined });

function worker(app: Site, caches: Storage, options: { active?: boolean; locks?: object; server?: (path: string, init?: RequestInit) => Response | Promise<Response>; quota?: number; estimate?: () => Promise<StorageEstimate> } = {}) {
  const handlers = new Map<string, (event: object) => void>();
  const requested: string[] = [];
  const claim = vi.fn();
  const skipWaiting = vi.fn();
  runInNewContext('delete Object.hasOwn;' + readFileSync('scripts/offline-worker.js', 'utf8'), {
    release: app.release, resources: app.resources, releaseBytes: app.bytes, caches, crypto, URL, Response: OldResponse, Headers,
    setInterval, clearInterval, setTimeout, AbortController,
    self: {
      registration: { active: options.active ? {} : null }, clients: { claim }, skipWaiting, addEventListener: (name: string, run: (event: object) => void) => handlers.set(name, run),
      navigator: { locks: options.locks, storage: { estimate: options.estimate ?? (async () => ({ usage: caches.usage, quota: options.quota ?? Infinity })) } },
    },
    location: new URL(app.base + 'offline.js', origin),
    fetch: async (target: RequestInfo, init?: RequestInit) => {
      const path = pathOf(target);
      requested.push(path);
      return options.server ? options.server(path, init) : new Response(app.files[path], { status: path in app.files ? 200 : 404 });
    },
  });
  const background: Promise<unknown>[] = [];
  const send = (name: string, event: object = {}) => new Promise<unknown>((resolve, reject) => {
    const take = (result: Promise<unknown>) => result.then(resolve, reject);
    const waitUntil = name === 'fetch' ? (work: Promise<unknown>) => background.push(work) : take;
    handlers.get(name)!({ waitUntil, respondWith: take, ...event });
  });
  const get = (path: string, request: object = {}) => send('fetch', {
    request: { method: 'GET', mode: 'cors', cache: 'default', headers: new Headers(), url: origin + path, ...request },
  }) as Promise<Response>;
  return {
    requested, claim, skipWaiting, send, get, settled: () => Promise.all(background),
    open: async () => (await get(app.base + 'analyze', { mode: 'navigate' })).text(),
    status: async (id?: string) => (await get(app.base + '.rzweb/offline-status', {
      mode: 'same-origin', headers: new Headers({ 'Content-Type': 'application/json' }),
      ...(id && { method: 'POST', json: async () => ({ id }) }),
    })).json(),
  };
}

async function installed(app: Site, caches: Storage) {
  const active = worker(app, caches);
  await active.send('install');
  await active.send('activate');
  return active;
}

const [first, second] = [site('one'), site('two')];
const files = (app: Site) => [...Object.keys(app.files), '/.rzweb/offline-contents'].sort();
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('downloads nothing for a release that does not fit and keeps the one in use', async () => {
  const caches = new Storage();
  const active = await installed(first, caches);
  const update = worker(second, caches, { quota: caches.usage + second.bytes - 1 });
  for (let visit = 0; visit < 2; visit++)
    await expect(update.send('install')).rejects.toThrow(/site storage/);
  expect(update.requested).toEqual([]);
  expect(await caches.keys()).toEqual([first.release, control]);
  expect(await active.open()).toBe('one shell');
  vi.stubGlobal('caches', caches);
  expect(await offlineFailure()).toMatch(/site storage/);
  await worker(second, caches, { quota: caches.usage + second.bytes }).send('install');
  expect(caches.names(second.release)).toEqual(files(second));
  expect(await offlineFailure()).toBeUndefined();
});

it('installs where a worker cannot ask for the free space', async () => {
  const caches = new Storage();
  const estimate = () => Promise.reject(new DOMException('The operation is not supported.', 'NotSupportedError'));
  await worker(first, caches, { estimate }).send('install');
  expect(caches.names(first.release)).toEqual(files(first));
});

it('downloads a release once when the browser refuses to store it', async () => {
  const caches = new Storage();
  caches.limit = first.bytes - 1;
  const install = worker(first, caches);
  for (let visit = 0; visit < 3; visit++) await expect(install.send('install')).rejects.toThrow(/needs 0\.0 MiB.*Quota/);
  expect(install.requested).toHaveLength(Object.keys(first.files).length);
  expect(await caches.keys()).toEqual([control]);
  const nearly = site('nearly');
  caches.limit = caches.usage + nearly.bytes;
  const last = worker(nearly, caches);
  for (let visit = 0; visit < 2; visit++) await expect(last.send('install')).rejects.toThrow('Quota');
  expect(last.requested).toHaveLength(Object.keys(nearly.files).length);
  caches.limit = Infinity;
  await worker(second, caches).send('install');
  let online = false;
  const other = site('three');
  const retried = worker(other, caches, { server: path => {
    if (!online) throw new TypeError('Failed to fetch');
    return new Response(other.files[path]);
  } });
  await expect(retried.send('install')).rejects.toThrow('Failed to fetch');
  online = true;
  await retried.send('install');
  expect(caches.names(other.release)).toEqual(files(other));
});

it('resumes an install that the browser stopped and leaves no part of a failed one', async () => {
  const caches = new Storage();
  const last = Object.keys(first.files).at(-1)!;
  const stopped = worker(first, caches, { server: path => path === last ? new Promise(() => {}) : new Response(first.files[path]) });
  void stopped.send('install');
  await vi.waitFor(() => expect(stopped.requested).toContain(last));
  caches.stores.get(first.release)!.get('/VERSION')!.bytes[0] ^= 1;
  const resumed = worker(first, caches);
  await resumed.send('install');
  expect(resumed.requested.sort()).toEqual(['/VERSION', last]);
  expect(caches.names(first.release)).toEqual(files(first));

  const partial = worker(second, caches, { server: path => path.endsWith('.wasm') ? new Promise(() => {}) : new Response(second.files[path]) });
  void partial.send('install');
  await vi.waitFor(() => expect(caches.names(second.release)).toHaveLength(3));
  await expect(worker(second, caches, { server: () => new Response(null, { status: 503 }) }).send('install')).rejects.toThrow('Unavailable');
  expect(await caches.has(second.release)).toBe(false);
});

it('goes on when the connection breaks inside a file, and says so when it breaks each time', async () => {
  vi.useFakeTimers();
  const passed = async <T>(work: Promise<T>) => {
    let ended = false;
    void work.finally(() => { ended = true; });
    while (!ended) await vi.advanceTimersByTimeAsync(1000);
    return work;
  };
  const caches = new Storage();
  const last = Object.keys(first.files).at(-1)!;
  const broken = () => new Response(new ReadableStream({ pull: stream => stream.error(new TypeError('Load failed')) }));
  let breaks = 2;
  const server = (path: string) => path === last && breaks-- > 0 ? broken() : new Response(first.files[path]);
  const weak = worker(first, caches, { server });
  await passed(weak.send('install'));
  expect(weak.requested.filter(path => path === last)).toHaveLength(3);
  expect(caches.names(first.release)).toEqual(files(first));

  breaks = Infinity;
  const failed = worker(first, new Storage(), { server }).send('install').catch(error => error.message);
  expect(await passed(failed)).toBe('The connection broke three times while rizin.wasm arrived. Load failed');
});

it('fetches a file again that ended too early without an error', async () => {
  const caches = new Storage();
  const last = Object.keys(first.files).at(-1)!;
  let cut = 2;
  const server = (path: string) => new Response(path === last && cut-- > 0 ? first.files[path].slice(0, 3) : first.files[path]);
  const weak = worker(first, caches, { server });
  await weak.send('install');
  expect(weak.requested.filter(path => path === last)).toHaveLength(3);
  expect(caches.names(first.release)).toEqual(files(first));

  cut = Infinity;
  await expect(worker(first, new Storage(), { server }).send('install')).rejects.toThrow('Resource changed during installation');
});

it('runs the new release when storage is too full to record its activation', async () => {
  const caches = new Storage();
  await installed(first, caches);
  const update = worker(second, caches);
  await update.send('install');
  caches.limit = caches.usage;
  await update.send('activate');
  expect(update.claim).toHaveBeenCalled();
  expect(await update.open()).toBe('two shell');
  const versions = (await update.status()).available.map(({ version }: { version: string }) => version);
  expect(versions).toEqual(['two', 'one']);
  caches.limit = Infinity;
  expect((await update.status(first.release)).selected).toBe(first.release);
  expect(await update.open()).toBe('one shell');
});

it('keeps an app below a path apart from the one at the root', async () => {
  const caches = new Storage();
  const root = await installed(first, caches);
  const below = await installed(site('below', '/tools/rzweb/'), caches);
  await installed(second, caches);
  const update = await installed(site('newer', '/tools/rzweb/'), caches);
  expect(await below.open()).toBe('below shell');
  expect(await update.open()).toBe('newer shell');
  expect((await update.status()).available.map(({ version }: { version: string }) => version)).toEqual(['newer', 'below']);
  expect((await root.status()).available.map(({ version }: { version: string }) => version)).toEqual(['one', 'two']);
  const outside = vi.fn();
  void update.get('/index.html').then(outside);
  await update.open();
  expect(outside).not.toHaveBeenCalled();
  expect((await caches.keys()).filter(name => name.includes('control'))).toEqual([control, control + '/tools/rzweb/']);
});

it('leaves nothing but another app when a host takes offline use away', async () => {
  const [app, below] = [site('1.0'), site('1.0', '/tools/')];
  const storage = new Storage();
  for (const each of [app, below]) {
    const installed = worker(each, storage);
    await installed.send('install');
    await installed.send('activate');
  }
  await storage.open('other');
  const unregister = vi.fn(async () => true);
  let activate: (event: object) => void;
  runInNewContext(readFileSync('scripts/remove-offline.js', 'utf8'), {
    caches: storage, URL, location: new URL('/offline.js', origin),
    self: { registration: { unregister }, addEventListener: (name: string, run: typeof activate) => { if (name === 'activate') activate = run; } },
  });
  await new Promise((resolve, reject) => activate({ waitUntil: (work: Promise<void>) => work.then(resolve, reject) }));
  expect(unregister).toHaveBeenCalledOnce();
  expect((await storage.keys()).sort()).toEqual(['other', below.release, control + '/tools/'].sort());
});

it('replaces a damaged file when the engine asks past the cache', async () => {
  const caches = new Storage();
  const active = await installed(first, caches);
  const path = '/runtime/one/rizin.wasm';
  caches.stores.get(first.release)!.get(path)!.bytes[0] ^= 1;
  const text = async (cache: string) => (await active.get(path, { cache })).text();
  active.requested.length = 0;
  expect(await text('default')).not.toBe(first.files[path]);
  expect(active.requested).toEqual([]);
  for (const cache of ['reload', 'default']) expect(await text(cache)).toBe(first.files[path]);
  expect(active.requested).toEqual([path]);
});

it('opens the app that the server has while nothing is stored', async () => {
  const engine = new Response('missing', { status: 404 });
  const served: Record<string, string> = { ...second.files, '/analyze': second.files['/index.html'] };
  const active = worker(first, new Storage(), { server: path => path in served ? new Response(served[path]) : engine });
  expect(await active.open()).toBe('two shell');
  expect(await (await active.get('/VERSION')).text()).toBe('two');
  expect(await active.get('/runtime/one/rizin.wasm')).toBe(engine);
  await expect(active.get('/assets/app.js')).rejects.toThrow('changed');
});

// chromium revives an open tab's worker without an install event.
function page(caches: Storage, active: ReturnType<typeof worker>, registered: { revived: boolean; waiting?: ReturnType<typeof worker> }) {
  const entries = new Map<string, string>();
  const state = (target: ReturnType<typeof worker>) => ({
    scriptURL: origin + '/offline.js',
    postMessage: (data: unknown, ports: { postMessage: (reply: unknown) => void }[] = []) => {
      void target.send('message', { data, ports });
    },
  });
  const registration = {
    addEventListener() {},
    active: state(active), waiting: registered.waiting && state(registered.waiting),
    update: async () => {}, unregister: async () => { current = undefined; },
  };
  let current: object | undefined = registration;
  const register = vi.fn(async () => {
    if (!registered.revived) await active.send('install');
    return current = registration;
  });
  vi.stubGlobal('caches', caches);
  vi.stubGlobal('location', new URL(origin));
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
    removeItem: (key: string) => entries.delete(key),
  });
  vi.stubGlobal('navigator', { serviceWorker: { register, getRegistrations: async () => current ? [current] : [] } });
  const visit = async () => {
    runInNewContext(readFileSync('scripts/register-offline.js', 'utf8'), {
      navigator, localStorage, console, addEventListener() {}, setInterval, clearInterval, URL, document: { currentScript: { src: origin + '/register-offline.js' } },
    });
    await register.mock.results.at(-1)?.value;
  };
  return { register, visit };
}

it('keeps offline files removed until the user installs them again', async () => {
  for (const revived of [true, false]) {
    const caches = new Storage();
    const active = await installed(first, caches);
    const { register, visit } = page(caches, active, { revived });
    await visit();
    expect(register).toHaveBeenCalledTimes(1);
    await clearCache();
    expect(await (await active.get('/assets/app.js')).text()).toBe(first.files['/assets/app.js']);
    await visit();
    expect(register).toHaveBeenCalledTimes(1);
    expect(await caches.keys()).toEqual([]);
    await installOffline();
    expect(caches.names(first.release)).toEqual(files(first));
    await visit();
    expect(register).toHaveBeenCalledTimes(3);
  }
});

it('leaves the worker of an open page after a removal, and an update brings no files back', async () => {
  const caches = new Storage();
  const active = await installed(first, caches);
  page(caches, active, { revived: true });
  await clearCache();
  // safari starts no engine for a page whose worker was unregistered.
  expect(await navigator.serviceWorker.getRegistrations()).toHaveLength(1);
  const update = worker(second, caches, { active: true });
  await update.send('install');
  expect(update.requested).toEqual([]);
  expect(await caches.keys()).toEqual([]);
  await active.send('install');
  await update.send('install');
  expect(caches.names(second.release)).toEqual(files(second));
});

it('reports an install whose worker the browser stopped', async () => {
  const caches = new Storage();
  const active = await installed(first, caches);
  page(caches, { ...active, send: () => new Promise(() => {}) }, { revived: true });
  await clearCache();
  vi.useFakeTimers();
  const failure = installOffline().catch(error => error.message);
  await vi.advanceTimersByTimeAsync(360_000);
  expect(await Promise.race([failure, 'still waiting'])).toBe('The browser stopped it.');
});

it('waits for a slow install as long as its worker runs', async () => {
  vi.useFakeTimers();
  const caches = new Storage();
  let online = true;
  const [last] = Object.keys(first.files).slice(-1);
  let arrive = () => {};
  const slow = new Promise<Response>(resolve => { arrive = () => resolve(new Response(first.files[last])); });
  const active = worker(first, caches, { server: path => path === last && !online ? slow : new Response(first.files[path]) });
  await active.send('install');
  page(caches, active, { revived: true });
  await clearCache();
  online = false;
  const failure = installOffline().then(() => 'installed', error => error.message);
  for (let second = 0; second < 240; second++) await vi.advanceTimersByTimeAsync(1000);
  expect(await Promise.race([failure, 'still waiting'])).toBe('still waiting');
  arrive();
  expect(await failure).toBe('installed');
  expect(caches.names(first.release)).toEqual(files(first));
});

it('keeps a worker awake while it installs', async () => {
  vi.useFakeTimers();
  const { visit } = page(new Storage(), await installed(first, new Storage()), { revived: true });
  const installing = Object.assign(new EventTarget(), { state: 'installing', postMessage: vi.fn() });
  const registration = Object.assign(new EventTarget(), { installing: null as typeof installing | null });
  const { serviceWorker } = navigator;
  vi.spyOn(serviceWorker, 'register').mockResolvedValue(registration as never);
  Object.assign(serviceWorker, { getRegistration: async () => registration });
  await visit();
  await vi.advanceTimersByTimeAsync(60_000);
  registration.installing = installing;
  registration.dispatchEvent(new Event('updatefound'));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(installing.postMessage.mock.calls.length).toBeGreaterThan(2);
  const settings = offlineFailure();
  installing.postMessage.mockClear();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(installing.postMessage.mock.calls.length).toBeGreaterThan(8);
  installing.state = 'installed';
  installing.dispatchEvent(new Event('statechange'));
  await settings;
  installing.postMessage.mockClear();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(installing.postMessage).not.toHaveBeenCalled();
});

it('installs the update that waited while the files were removed', async () => {
  const caches = new Storage();
  const active = await installed(first, caches);
  const update = worker(second, caches);
  await update.send('install');
  page(caches, active, { revived: true, waiting: update });
  await clearCache();
  await installOffline();
  expect(caches.names(second.release)).toEqual(files(second));
  expect(update.skipWaiting).toHaveBeenCalled();
});

it('fails an install whose files were removed while it ran', async () => {
  const caches = new Storage();
  const [last] = Object.keys(first.files).slice(-1);
  let arrive = () => {};
  const running = worker(first, caches, { server: path => path === last
    ? new Promise(resolve => { arrive = () => resolve(new Response(first.files[path])); }) : new Response(first.files[path]) });
  const install = running.send('install');
  await vi.waitFor(() => expect(running.requested).toContain(last));
  page(caches, running, { revived: true });
  await clearCache();
  arrive();
  await expect(install).rejects.toThrow('removed');
  expect(await caches.has(first.release)).toBe(false);
});

it('drops the last reason once another attempt runs', async () => {
  const caches = new Storage();
  vi.stubGlobal('caches', caches);
  await expect(worker(first, caches, { server: () => new Response(null, { status: 503 }) }).send('install')).rejects.toThrow();
  expect(await offlineFailure()).toMatch('Unavailable');
  void worker(first, caches, { server: () => new Promise(() => {}) }).send('install');
  await vi.waitFor(async () => expect(await offlineFailure()).toBeUndefined());
});

it('keeps signatures after their first use, apart from the release', async () => {
  const caches = new Storage();
  const file = '/runtime/data/' + digest('names');
  const app = { ...first, files: { ...first.files, [file]: 'names' } };
  const active = await installed(app, caches);
  expect(active.requested).not.toContain(file);
  for (let use = 0; use < 2; use++) {
    expect(await (await active.get(file)).text()).toBe('names');
    await active.settled();
  }
  expect(active.requested.filter(path => path === file)).toHaveLength(1);
  const next = await installed(second, caches);
  expect(await (await next.get(file)).text()).toBe('names');
  const own = new Storage();
  const other = worker(app, own);
  expect(await (await other.get(file, { headers: new Headers({ 'X-Rzweb-Load': 'one' }) })).text()).toBe('names');
  await other.settled();
  expect(own.stores.get('rzweb-engine-data')?.size ?? 0).toBe(0);
  const store = new Storage();
  const damaged = worker(app, store, { server: () => new Response('other') });
  expect(await (await damaged.get(file)).text()).toBe('other');
  await damaged.settled();
  expect(store.stores.get('rzweb-engine-data')?.size ?? 0).toBe(0);
  vi.stubGlobal('caches', caches);
  vi.stubGlobal('navigator', {});
  await clearCache();
  expect(await caches.keys()).toEqual([]);
});

it('ends the download of signatures when the page no longer loads', async () => {
  const file = '/runtime/data/' + digest('names');
  const free = new Map<string, () => void>();
  const locks = { request: (name: string, { signal }: { signal: AbortSignal }, run: () => void) => new Promise((_, reject) => {
    free.set(name, run);
    signal.addEventListener('abort', () => { free.delete(name); reject(signal.reason); });
  }) };
  const headers = new Headers({ 'X-Rzweb-Load': 'one' });
  const server = (_: string, init?: RequestInit) => new Promise<Response>((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)));
  const given = worker(first, new Storage(), { locks, server }).get(file, { headers });
  const outcome = expect(given).rejects.toThrow(/abort/);
  await vi.waitFor(() => expect(free.has('one')).toBe(true));
  free.get('one')!();
  await outcome;
  await vi.waitFor(() => expect(free.size).toBe(0));
  const whole = worker(first, new Storage(), { locks, server: () => new Response('names') });
  expect(await (await whole.get(file, { headers })).text()).toBe('names');
  await whole.settled();
  expect(free.size).toBe(0);
});

it('passes on what the server says about signatures, and their bytes as they arrive', async () => {
  const file = '/runtime/data/' + digest('names');
  let part!: ReadableStreamDefaultController<Uint8Array>;
  const slow = new Response(new ReadableStream<Uint8Array>({ start: controller => { part = controller; } }));
  const answers = [new Response(null, { status: 404 }), slow];
  const active = worker(first, new Storage(), { server: () => answers.shift()! });
  expect((await active.get(file)).status).toBe(404);
  const reader = (await active.get(file)).body!.getReader();
  part.enqueue(new TextEncoder().encode('na'));
  expect((await reader.read()).value).toHaveLength(2);
});
