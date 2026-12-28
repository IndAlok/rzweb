import type { RuntimeManifest } from '../../../mcp/src/runtimeManifest';
import type { EngineFiles } from '../../../mcp/src/engineFile';
import { deviceMemory } from '../deviceMemory';
import { ENGINE_BASE } from '../utils/version';
import { endWorker } from './endWorker';
import RizinWorker from './rizin.worker.ts?worker';
import type { PluginAnswers, PluginFile } from '../../../mcp/src/ownPlugins';
import type { LoadedBytes, LoadedRuntime, RizinControl, RizinLoadPhase, RizinOutbound } from './rizinProtocol';

export interface RizinModule {
  print: (text: string) => void;
  printErr: (text: string) => void;
  onRuntimeInitialized: () => void;
  callMain: (args: string[]) => number;
  FS: EngineFiles & {
    writeFile: (path: string, data: Uint8Array | string) => void;
    readFile: (path: string, opts?: { encoding?: string }) => Uint8Array | string;
    mkdir: (path: string) => void;
    unlink: (path: string) => void;
    rmdir: (path: string) => void;
    readdir: (path: string) => string[];
    stat: (path: string) => { mode: number; mtime: Date | number };
    utime: (path: string, atime: number, mtime: number) => void;
    chdir: (path: string) => void;
    chmod: (path: string, mode: number) => void;
    init: (
      stdin: (() => number | null) | null,
      stdout: ((code: number) => void) | null,
      stderr: ((code: number) => void) | null
    ) => void;
  };
  ccall: (name: string, returnType: string, argTypes: string[], args: unknown[]) => unknown;
  cwrap: (name: string, returnType: string, argTypes: string[]) => (...args: unknown[]) => unknown;
  runtimeKey?: string;
  hasHeaderImport?: boolean;
  databases?: string[];
  plugins?: { files: PluginFile[]; problem?: string };
  ownPlugins?: PluginAnswers;
  manifest?: RuntimeManifest;
  profile?: { version: string; variant: RuntimeManifest['variant']; sessionAbi?: number; build: string };
  breakRequested?: (written?: number) => boolean;
  _printHandler?: (text: string) => void;
  _printErrHandler?: (text: string) => void;
}

export type ProgressCallback = (phase: RizinLoadPhase, loaded?: LoadedBytes) => void;

export function destroyRizinWorker(worker: Worker | null | undefined): void {
  if (worker) void endWorker(worker);
}

interface StartOptions {
  onProgress?: ProgressCallback;
  signal?: AbortSignal;
  name?: string;
  stored?: boolean;
}

let runtime: LoadedRuntime | undefined;

export const linkedPlugins = () => runtime?.manifest.plugins ?? [];

function startOnce({ onProgress, signal, name, stored }: StartOptions): Promise<Worker> {
  return new Promise<Worker>((resolve, reject) => {
    const w = new RizinWorker({ name });
    let timer: ReturnType<typeof setTimeout>;
    // only silence times out, a slow download keeps reporting.
    const wait = () => {
      clearTimeout(timer);
      timer = setTimeout(() => fail('Rizin did not start in time'), 90000);
    };
    wait();

    const cleanup = () => {
      clearTimeout(timer);
      w.removeEventListener('message', handleMessage);
      w.removeEventListener('error', handleError);
      w.removeEventListener('messageerror', handleDecodeError);
      signal?.removeEventListener('abort', abort);
    };

    const fail = (reason: unknown) => {
      cleanup();
      void endWorker(w);
      reject(typeof reason === 'string' ? new Error(reason) : reason);
    };

    const abort = () => fail(signal?.reason);
    const handleDecodeError = () => fail('Rizin did not start: its answer cannot be read');
    const report: ProgressCallback = (phase, loaded) => {
      try {
        onProgress?.(phase, loaded);
      } catch (error) {
        console.error('Rizin progress notification failed', error);
      }
    };
    const handleMessage = (event: MessageEvent<RizinOutbound>) => {
      const data = event.data;
      if (!('event' in data)) return;
      wait();
      if (data.event === 'progress') {
        if (data.phase === 'error') fail(data.message);
        else report(data.phase, data.loaded);
      } else if (data.event === 'runtime') {
        runtime = data.runtime;
        first?.share();
        if (stored) {
          cleanup();
          resolve(w);
        }
      } else if (data.event === 'ready') {
        cleanup();
        resolve(w);
      }
    };

    const handleError = (event: ErrorEvent) => {
      fail(event.message || 'The engine did not start. Reload the page.');
    };

    w.addEventListener('message', handleMessage);
    w.addEventListener('error', handleError);

    w.addEventListener('messageerror', handleDecodeError);
    signal?.addEventListener('abort', abort, { once: true });
    report('initializing');
    const init: RizinControl = { control: 'init', runtime, stored };
    if (signal?.aborted) return;
    try {
      w.postMessage(init);
    } catch (error) {
      fail(error);
    }
  });
}

// retry delays: closed engines free memory late, and small devices run out.
const AGAIN = [1000, 4000];

async function startWorker(options: StartOptions): Promise<Worker> {
  for (const time of AGAIN) {
    try {
      return await startOnce(options);
    } catch (error) {
      options.signal?.throwIfAborted();
      if (!/too little memory|out of memory|allocate/i.test(String(error))) throw error;
    }
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, time);
      options.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(options.signal!.reason); }, { once: true });
    });
  }
  return startOnce(options);
}

interface FirstStart {
  name?: string;
  worker: Promise<Worker>;
  loaded: Promise<unknown>;
  share: () => void;
  waiting: Set<ProgressCallback>;
  news: Parameters<ProgressCallback>;
  end: () => void;
  timer?: ReturnType<typeof setTimeout>;
}
let first: FirstStart | undefined;

// ms an unwanted load keeps going. a file's page asks right after its dialog closes.
const KEPT = 3000;

function loadFirst(name?: string): FirstStart {
  const stop = new AbortController();
  const waiting: FirstStart['waiting'] = new Set();
  const news: FirstStart['news'] = ['initializing'];
  let share = () => {};
  const shared = new Promise<void>(resolve => { share = resolve; });
  const worker = startWorker({
    name, signal: stop.signal,
    onProgress: (phase, loaded) => {
      news.splice(0, 2, phase, loaded);
      waiting.forEach(tell => tell(phase, loaded));
    },
  });
  const start: FirstStart = {
    name, worker, loaded: Promise.race([worker, shared]), share, waiting, news,
    end: () => {
      clearTimeout(start.timer);
      if (first === start) first = undefined;
      stop.abort();
      worker.then(destroyRizinWorker, () => undefined);
    },
  };
  worker.then(() => { if (!waiting.size) start.end(); }, start.end);
  start.loaded.catch(() => undefined);
  return start;
}

export function prepareEngine(): void {
  if (warming) void warming.then(prepareEngine);
  else if (!runtime) first ??= loadFirst('preview');
}

let warming: Promise<void> | undefined;

// precompiles the offline engine so the first file starts fast, fetching nothing.
// a failure shows at the next start.
export async function warmEngine(): Promise<void> {
  const { connection } = navigator as { connection?: { saveData?: boolean } };
  if (!import.meta.env.VITE_RIZIN_MANIFEST_SHA256 || connection?.saveData || deviceMemory() < 4) return;
  if (!await globalThis.caches?.match(`${ENGINE_BASE}/rizin.wasm`).catch(() => undefined) || runtime || first) return;
  warming ??= startWorker({ name: 'preview', stored: true }).then(destroyRizinWorker, () => undefined).finally(() => { warming = undefined; });
  return warming;
}

export async function createRizinWorker(options: StartOptions = {}): Promise<Worker> {
  const { onProgress, signal, name } = options;
  if (warming) await warming;
  signal?.throwIfAborted();
  if (runtime) return startWorker(options);
  const start = first ??= loadFirst(name);
  const own = start.name === name;
  const tell: ProgressCallback = (phase, loaded) => onProgress?.(phase, loaded);
  let leave = () => {};
  clearTimeout(start.timer);
  start.waiting.add(tell);
  try {
    tell(...start.news);
    await new Promise<unknown>((resolve, reject) => {
      leave = () => reject(signal!.reason);
      signal?.addEventListener('abort', leave);
      (own ? start.worker : start.loaded).then(resolve, reject);
    });
    // unpinned engines can't be shared.
    if (first === start && (own || !runtime)) {
      first = undefined;
      return start.worker;
    }
  } finally {
    signal?.removeEventListener('abort', leave);
    start.waiting.delete(tell);
    if (first === start && !start.waiting.size) start.timer = setTimeout(start.end, KEPT);
  }
  return createRizinWorker(options);
}

export async function loadRizinModule(
  options: {
    onProgress?: ProgressCallback;
    signal?: AbortSignal;
  } = {}
): Promise<Worker> {
  return createRizinWorker(options);
}

export { clearCache, getCachedVersions } from './offlineCache';
