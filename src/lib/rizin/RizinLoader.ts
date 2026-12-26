import type { RuntimeManifest } from '../../../mcp/src/runtimeManifest';
import type { EngineFiles } from '../../../mcp/src/engineFile';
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
  // of the person, and why they could not be read.
  plugins?: { files: PluginFile[]; problem?: string };
  ownPlugins?: PluginAnswers;
  manifest?: RuntimeManifest;
  profile?: { version: string; variant: RuntimeManifest['variant']; sessionAbi?: number; build: string };
  // asked at every point where a running command can stop.
  breakRequested?: () => boolean;
  _printHandler?: (text: string) => void;
  _printErrHandler?: (text: string) => void;
}

export type ProgressCallback = (phase: RizinLoadPhase, loaded?: LoadedBytes) => void;

export function destroyRizinWorker(worker: Worker | null | undefined): void {
  worker?.terminate();
}

interface StartOptions {
  onProgress?: ProgressCallback;
  signal?: AbortSignal;
  // shown by the developer tools of the browser.
  name?: string;
}

// what the first worker loaded, for those after it.
let runtime: LoadedRuntime | undefined;

export const linkedPlugins = () => runtime?.manifest.plugins ?? [];

function startWorker({ onProgress, signal, name }: StartOptions): Promise<Worker> {
  return new Promise<Worker>((resolve, reject) => {
    const w = new RizinWorker({ name });
    let timer: ReturnType<typeof setTimeout>;
    // only silence counts, a slow connection keeps reporting.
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
      w.terminate();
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
    const init: RizinControl = { control: 'init', runtime };
    if (signal?.aborted) return;
    try {
      w.postMessage(init);
    } catch (error) {
      fail(error);
    }
  });
}

// the start that loads the engine. whoever asks meanwhile waits for it.
interface FirstStart {
  name?: string;
  worker: Promise<Worker>;
  // before the worker is ready the others can already start from the same code.
  loaded: Promise<unknown>;
  share: () => void;
  waiting: Set<ProgressCallback>;
  news: Parameters<ProgressCallback>;
  end: () => void;
  timer?: ReturnType<typeof setTimeout>;
}
let first: FirstStart | undefined;

// how long the load goes on that nobody waits for. the page of a file asks right after its dialog has closed.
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

// loads the engine before a person has chosen the file that needs it.
export function prepareEngine(): void {
  if (!runtime) first ??= loadFirst('preview');
}

export async function createRizinWorker(options: StartOptions = {}): Promise<Worker> {
  const { onProgress, signal, name } = options;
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
    // an engine that is not pinned cannot be shared.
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
