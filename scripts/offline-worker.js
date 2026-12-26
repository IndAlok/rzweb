// the build supplies the release id, the digest of each packaged asset and their total size.
const base = new URL('./', location.href).pathname;
// caches belong to the whole origin. an app below a path has its own.
const place = base === '/' ? '' : base;
const isRelease = name => typeof name === 'string' && name.endsWith(place)
  && /^rzweb-offline-[a-f0-9]{64}$/.test(name.slice(0, name.length - place.length));
const controlName = 'rzweb-offline-control-v1' + place;
// the page keeps signatures here too, src/lib/rizin/engineData.ts.
const dataName = 'rzweb-engine-data' + place;
const dataPath = base + 'runtime/data/';
const selectionPath = base + '.rzweb/offline-selection';
const statusPath = base + '.rzweb/offline-status';
const contentsPath = base + '.rzweb/offline-contents';
const failurePath = base + '.rzweb/offline-failure';

const json = (value, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

async function sha256(bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
}

// a weak line breaks in the middle of a large file. the next try often gets through.
async function downloaded(path) {
  for (let left = 2; ; left--) {
    let response;
    try {
      response = await fetch(path, { cache: 'reload' });
      if (response.ok) return { response, bytes: await response.arrayBuffer() };
    } catch (error) {
      if (!left) throw new Error(`The connection broke three times while ${path.split('/').pop()} arrived. ${error.message}`);
      await new Promise(resolve => setTimeout(resolve, 1000));
      continue;
    }
    throw new Error('Unavailable resource ' + path);
  }
}

async function verifiedResponse(path, digest) {
  const { response, bytes } = await downloaded(path);
  if (await sha256(bytes) !== digest) throw new Error('Resource changed during installation ' + path);
  // chromium can't cache a large streamed body on a nearly full disk, and no browser
  // accepts a redirected response for a page load.
  const headers = new Headers(response.headers);
  headers.delete('Content-Encoding');
  headers.delete('Content-Length');
  return new Response(bytes, { headers });
}

async function recorded(path) {
  const stored = await caches.match(path, { cacheName: controlName });
  return (await stored?.json()) ?? {};
}

async function record(path, value) {
  const control = await caches.open(controlName);
  await control.put(path, json(value));
}

// a full store can refuse the record of an activation, but the worker that runs is always the newer one.
async function selection() {
  const state = await recorded(selectionPath);
  return state.current && state.current !== release
    ? { current: release, selected: release, previous: state.selected } : state;
}

async function manifest(name) {
  if (!isRelease(name)) return undefined;
  const entry = await caches.match(contentsPath, { cacheName: name });
  return entry?.json();
}

async function completeRelease(name) {
  const contents = await manifest(name);
  if (!contents) return null;
  const cache = await caches.open(name);
  const cached = new Set((await cache.keys()).map(request => new URL(request.url).pathname));
  if (!Object.keys(contents).every(path => cached.has(path))) return null;
  const version = await cache.match(base + 'VERSION');
  return version ? { id: name, version: (await version.text()).trim() } : null;
}

const megabytes = bytes => (bytes / 1048576).toFixed(1) + ' MiB';

async function installRelease() {
  const failure = await recorded(failurePath);
  // browsers try again on every visit. one full download is enough to learn that it can't be stored.
  if (failure.refused === release) throw new Error(failure.message);
  if (failure.message) await (await caches.open(controlName)).delete(failurePath);
  const existing = await completeRelease(release);
  let refused;
  try {
    const cache = await caches.open(release);
    const store = (path, response) => cache.put(path, response).catch(error => {
      refused = release;
      throw new Error(`It needs ${megabytes(releaseBytes)} of site storage and the browser refused it. ${error.message}`);
    });
    // an install that the browser stopped goes on with what it had stored.
    const missing = [];
    let needed = releaseBytes;
    for (const [path, digest] of Object.entries(resources)) {
      const bytes = await (await cache.match(path))?.arrayBuffer();
      if (bytes && await sha256(bytes) === digest) needed -= bytes.byteLength;
      else missing.push(path);
    }
    // safari 17 has the function in a worker and refuses the call. the browser still refuses what does not fit.
    const { quota, usage } = (await self.navigator?.storage?.estimate?.().catch(() => undefined)) ?? {};
    if (quota - usage < needed)
      throw new Error(`It needs ${megabytes(needed)} of site storage and this browser offers ${megabytes(Math.max(0, quota - usage))}.`);
    for (const path of missing) await store(path, await verifiedResponse(path, resources[path]));
    // A cache is eligible for recovery only after every digest was checked.
    await store(contentsPath, json(resources));
    if (!(await manifest(release))) throw new Error('Its files were removed while it ran.');
  } catch (error) {
    if (!existing) await caches.delete(release);
    await record(failurePath, { message: error.message, refused }).catch(() => {});
    throw error;
  }
}

// the worker of an open page outlives a removal. after that only the user installs again.
const removed = async () => Boolean(self.registration.active) && !(await caches.keys()).some(isRelease);

self.addEventListener('install', event => event.waitUntil(removed().then(gone => gone || installRelease())));

// a worker that stayed after a removal gets no other install event.
self.addEventListener('message', event => {
  if (event.data !== 'install') return;
  const [port] = event.ports;
  // the page takes silence for a worker that the browser stopped.
  const running = setInterval(() => port.postMessage(null), 5000);
  const answer = failure => { clearInterval(running); port.postMessage(failure); };
  event.waitUntil(installRelease().then(() => self.skipWaiting()).then(() => answer(''), error => answer(error.message)));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const state = await recorded(selectionPath);
    const candidates = [state.selected, state.current, state.previous];
    let previous = null;
    for (const candidate of new Set(candidates)) {
      if (candidate && candidate !== release && await completeRelease(candidate)) {
        previous = candidate;
        break;
      }
    }
    for (const key of await caches.keys()) {
      if (isRelease(key) && key !== previous && key !== release) await caches.delete(key);
    }
    // selection() makes up for a missing record.
    await record(selectionPath, { current: release, selected: release, previous }).catch(() => {});
    await self.clients.claim();
  })());
});

// they come when rizin opens them and stay for the next time.
async function signatures(request, path) {
  const cached = request.cache === 'reload' ? undefined : await caches.match(path, { cacheName: dataName });
  if (cached) return cached;
  const response = await verifiedResponse(path, path.slice(dataPath.length));
  await caches.open(dataName).then(cache => cache.put(path, response.clone())).catch(() => {});
  return response;
}

let selectionQueue = Promise.resolve();

async function offlineStatus(request) {
  try {
    const state = await selection();
    const current = await completeRelease(release);
    const previous = state.previous ? await completeRelease(state.previous) : null;
    const available = [current, previous].filter(Boolean);
    if (request.method === 'POST') {
      const { id } = await request.json();
      const selected = available.find(candidate => candidate.id === id);
      if (!selected) throw new Error('This offline release is no longer complete.');
      state.selected = selected.id;
      await record(selectionPath, state);
    }
    const selected = available.find(candidate => candidate.id === state.selected)?.id ?? current?.id;
    return json({ current: current?.id, selected, available });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : String(error) }, 400);
  }
}

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (url.origin !== location.origin) return;
  if (url.pathname === statusPath && request.mode === 'same-origin' &&
      (request.method === 'GET' || (request.method === 'POST' && request.headers.get('Content-Type') === 'application/json'))) {
    const response = selectionQueue.then(() => offlineStatus(request));
    selectionQueue = response.then(() => undefined);
    event.respondWith(response);
    return;
  }
  if (request.method !== 'GET') return;
  if (url.pathname.startsWith(dataPath)) {
    event.respondWith(signatures(request, url.pathname));
    return;
  }
  const route = request.mode === 'navigate' && ['', 'analyze', 'analyze/'].some(name => url.pathname === base + name);
  const path = route ? base + 'index.html' : url.pathname;
  if (!(path in resources) && !path.startsWith(base + 'assets/') && !path.startsWith(base + 'runtime/')) return;
  event.respondWith((async () => {
    const state = await selection();
    const preferred = route && state.selected !== release && !(await completeRelease(state.selected))
      ? release : state.selected;
    const candidates = [preferred, release, state.previous].filter(name => isRelease(name));
    // the engine asks past the cache after a file failed its digest.
    if (route || request.cache !== 'reload') {
      for (const name of new Set(candidates)) {
        const cached = await caches.match(path, { cacheName: name });
        if (cached) return cached;
      }
    }
    for (const name of new Set(candidates)) {
      const packaged = name === release ? resources : await manifest(name);
      if (!packaged || !(path in packaged)) continue;
      // after a removal the server may have a newer app, and the engine checks its own files.
      if (!path.startsWith(base + 'assets/') && !(await caches.has(name))) continue;
      const response = await verifiedResponse(path, packaged[path]);
      try {
        // an open page outlives the removal of its release.
        if (await caches.has(name)) await (await caches.open(name)).put(path, response.clone());
      } catch {
        // A full cache may still serve a verified online response.
      }
      return response;
    }
    return fetch(request);
  })());
});
