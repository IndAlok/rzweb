import { dataCache } from './engineData';

const base = import.meta.env.BASE_URL;
// the same names as in scripts/offline-worker.js.
const place = base === '/' ? '' : base;
const isRelease = (name: string) => name.endsWith(place) && /^rzweb-offline-[a-f0-9]{64}$/.test(name.slice(0, name.length - place.length));
const controlName = 'rzweb-offline-control-v1' + place;
const failurePath = base + '.rzweb/offline-failure';
const removedKey = 'rzweb-offline-removed' + place;

function remember(removed: boolean) {
  try {
    if (removed) localStorage.setItem(removedKey, '1');
    else localStorage.removeItem(removedKey);
  } catch {
    // without site data the next visit installs again.
  }
}

export async function getCachedVersions(): Promise<string[]> {
  try {
    if (!globalThis.caches) return [];
    const versions = new Set<string>();
    for (const name of await caches.keys()) {
      if (!isRelease(name)) continue;
      const version = await caches.match(base + 'VERSION', { cacheName: name });
      const label = (await version?.text())?.trim();
      const id = label?.match(/\(([a-f0-9]{16})\)$/)?.[1];
      if (!label || !id) continue;
      const required = [
        base + 'index.html',
        ...['manifest.json', 'rizin.js', 'rizin.wasm'].map((file) => base + 'runtime/' + id + '/' + file),
      ];
      if ((await Promise.all(required.map((path) => caches.match(path, { cacheName: name })))).every(Boolean))
        versions.add(label);
    }
    return [...versions].sort();
  } catch {
    // storage can be refused where workers are allowed.
    return [];
  }
}

// the reason that the worker recorded for its last failed install.
async function recordedFailure(): Promise<string | undefined> {
  const stored = await globalThis.caches?.match(failurePath, { cacheName: controlName });
  return (await stored?.json())?.message;
}

const stopped = 'The browser stopped it.';

// firefox stops a worker after a minute without a message. one file on a slow line takes longer.
const keepRunning = (worker: () => ServiceWorker | null) => setInterval(() => worker()?.postMessage('go on'), 10000);

async function finished(registration: ServiceWorkerRegistration): Promise<string | undefined> {
  const worker = registration.installing!;
  // the timer holds the registration: safari 18 reports nothing about its worker once nobody does.
  const running = keepRunning(() => registration.installing);
  await new Promise(resolve => worker.addEventListener('statechange', resolve, { once: true }));
  clearInterval(running);
  return worker.state === 'redundant' ? await recordedFailure() ?? stopped : undefined;
}

// a worker that is not new installs on request and reports until it answers with the reason of a failure.
function requestInstall(worker: ServiceWorker): Promise<string> {
  return new Promise(resolve => {
    const { port1, port2 } = new MessageChannel();
    const running = keepRunning(() => worker);
    let timer: ReturnType<typeof setTimeout>;
    const finish = (failure: string) => { clearTimeout(timer); clearInterval(running); port1.close(); resolve(failure); };
    const wait = () => { clearTimeout(timer); timer = setTimeout(finish, 30000, stopped); };
    port1.onmessage = ({ data }) => data === null ? wait() : finish(data);
    wait();
    worker.postMessage('install', [port2]);
  });
}

// calls back once an installed update waits for the open pages.
export async function onWaitingUpdate(ready: () => void) {
  const registration = await globalThis.navigator?.serviceWorker?.ready;
  if (!registration) return;
  // after a removal the server has the new version already.
  const tell = async () => { if ((await getCachedVersions()).length) ready(); };
  const watch = (worker: ServiceWorker | null) => worker?.addEventListener('statechange', () => { if (worker.state === 'installed') void tell(); });
  if (registration.waiting) void tell();
  watch(registration.installing);
  registration.addEventListener('updatefound', () => watch(registration.installing));
}

export const updateReady = 'Close every RzWeb tab, then open RzWeb again. Saved projects stay.';

let requested: Promise<void> | undefined;

// waits for an install that is running. resolves with the reason if the last one failed.
export async function offlineFailure(running?: () => void): Promise<string | undefined> {
  const registration = await globalThis.navigator?.serviceWorker?.getRegistration();
  if (requested || registration?.installing) running?.();
  if (requested) await requested.catch(() => {});
  else if (registration?.installing) return finished(registration);
  return recordedFailure();
}

async function install(): Promise<void> {
  remember(false);
  await (await caches.open(controlName)).delete(failurePath);
  const registration = await navigator.serviceWorker.register(base + 'offline.js');
  if (registration.active) await registration.update();
  const arrived = registration.installing;
  let failure = arrived ? await finished(registration) : await recordedFailure();
  // after a removal an update arrives without its files.
  if (!failure && !(arrived && (await getCachedVersions()).length)) failure = await requestInstall((registration.waiting ?? registration.active)!);
  if (failure) throw new Error(failure);
}

export function installOffline(): Promise<void> {
  return requested ??= install().finally(() => { requested = undefined; });
}

// only when somebody removes the offline copy. other workers, projects, settings and caches stay.
export async function clearCache(): Promise<void> {
  remember(true);
  if (globalThis.navigator?.serviceWorker) {
    for (const registration of await navigator.serviceWorker.getRegistrations()) {
      const script = registration.active ?? registration.waiting ?? registration.installing;
      if (script && script.scriptURL === new URL(base + 'offline.js', location.origin).href) {
        // safari starts no worker for a page whose own one was unregistered. without files it leaves the page to the server.
        if (!registration.active) await registration.unregister();
        // an update that still arrives would store its files after the removal.
        else if (registration.installing) await finished(registration);
      }
    }
  }
  if (!globalThis.caches) return;
  for (const name of await caches.keys()) {
    if (isRelease(name) || name === controlName || name === dataCache) await caches.delete(name);
  }
}
