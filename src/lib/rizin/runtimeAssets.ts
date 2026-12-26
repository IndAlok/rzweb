import { readerOf } from '../../../mcp/src/answerReader';
import { inventoryFile, inventoryText, parseInventory } from '../../../mcp/src/runtimeInventory';
import { checkAsset, parseManifest, type RuntimeFile } from '../../../mcp/src/runtimeManifest';

export async function sha256(data: BufferSource) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('');
}

// announces each chunk, so a slow download can be told from a stalled one. a known size saves a second copy in memory.
export async function download(url: string, request = fetch, received: (bytes: number) => void = () => {}, init?: RequestInit, size = 0) {
  const response = await request(url, init);
  if (!response.ok) throw new Error('HTTP ' + response.status + ' fetching ' + url.slice(url.lastIndexOf('/') + 1));
  let bytes = new Uint8Array(size);
  let done = 0;
  const reader = readerOf(response);
  for (let part = await reader?.read(); part && !part.done; part = await reader!.read()) {
    const end = done + part.value.length;
    if (end > bytes.length) {
      const larger = new Uint8Array(Math.max(end, 2 * bytes.length));
      larger.set(bytes.subarray(0, done));
      bytes = larger;
    }
    bytes.set(part.value, done);
    done = end;
    received(part.value.length);
  }
  return done === bytes.length ? bytes.buffer : bytes.slice(0, done).buffer;
}

// a mismatch can come from a damaged cached copy. ask the server once before giving up.
export async function readAsset(
  base: string, name: string, request: typeof fetch,
  check: (size: number, digest: string) => void, received?: (bytes: number) => void, size?: number, arrived?: (bytes: ArrayBuffer) => void,
) {
  async function read(cache?: RequestCache) {
    const bytes = await download(base + '/' + name, request, received, { redirect: 'error', cache }, size);
    arrived?.(bytes);
    const digest = await sha256(bytes);
    return { bytes, verify: () => check(bytes.byteLength, digest) };
  }
  const { bytes, verify } = await read();
  try {
    verify();
    return bytes;
  } catch (mismatch) {
    try {
      const fresh = await read('reload');
      fresh.verify();
      return fresh.bytes;
    } catch {
      throw mismatch;
    }
  }
}

export async function verifiedManifest(base: string, pin: string, request = fetch) {
  if (!/^[0-9a-f]{64}$/.test(pin)) throw new Error('The hash of the list of engine files is not valid.');
  const raw = await readAsset(base, 'manifest.json', request, (_, digest) => {
    if (digest !== pin) throw new Error('The list of engine files does not match its hash.');
  });
  return { manifest: parseManifest(new TextDecoder().decode(raw)), raw };
}

// the settings read this without loading the engine once more.
export async function runtimeReport(base: string, pin: string, evidence?: string, request = fetch) {
  const { manifest, raw } = await verifiedManifest(base, pin, request);
  if (!evidence) return { manifest, raw };
  const packed = await readAsset(base, inventoryFile, request, (_, digest) => {
    if (digest !== evidence) throw new Error('The report of the engine does not match its hash.');
  });
  const report = inventoryText(new Uint8Array(packed));
  return { manifest, raw, inventory: parseInventory(report, manifest, pin), report };
}

// checks the bytes that the worker runs, on first use and offline.
async function runtimeFrom(
  base: string, pin: string, request: typeof fetch, received?: (bytes: number, total: number) => void, arrived?: (wasm: ArrayBuffer) => void,
) {
  const { manifest } = await verifiedManifest(base, pin, request);
  const total = manifest.assets['rizin.js'].bytes + manifest.assets['rizin.wasm'].bytes;
  const asset = (name: RuntimeFile) => readAsset(base, name, request,
    (size, digest) => checkAsset(manifest, name, size, digest), bytes => received?.(bytes, total), manifest.assets[name].bytes,
    name === 'rizin.wasm' ? arrived : undefined);
  const [glue, wasm] = await Promise.all([asset('rizin.js'), asset('rizin.wasm')]);
  return { glue, wasm, manifest };
}

// at this pace the engine takes five minutes.
const patience = 10_000;
const slow = 2 * 2 ** 20;

// the next place is asked when one fails or hardly moves. the first complete engine counts.
// `arrived` gets the module before its digest is known, to compile it meanwhile. nothing of it may run before this resolves.
export function verifiedRuntime(
  places: string | string[], pin: string, request = fetch, received?: (bytes: number, total: number) => void, arrived?: (wasm: ArrayBuffer) => void,
) {
  const waiting = [places].flat();
  const running = new Set<AbortController>();
  let failure: unknown;
  let most = 0;
  return new Promise<Awaited<ReturnType<typeof runtimeFrom>>>((resolve, reject) => {
    const next = () => {
      const base = waiting.shift();
      if (base === undefined) return;
      const own = new AbortController();
      running.add(own);
      let size = 0;
      let before = 0;
      let all = Infinity;
      const watch = setInterval(() => {
        if (size - before < Math.min(slow, all - before)) next();
        before = size;
      }, patience);
      own.signal.addEventListener('abort', () => clearInterval(watch));
      runtimeFrom(base, pin, (url, init) => request(url, { ...init, signal: own.signal }), (bytes, total) => {
        size += bytes;
        all = total;
        if (size <= most) return;
        received?.(size - most, total);
        most = size;
      }, arrived).then(resolve, error => {
        failure ??= error;
        own.abort();
        running.delete(own);
        next();
        if (!running.size) reject(failure);
      });
    };
    next();
  }).finally(() => {
    waiting.length = 0;
    running.forEach(place => place.abort());
  });
}
