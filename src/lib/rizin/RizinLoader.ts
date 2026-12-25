import type { EngineFiles } from '../../../mcp/src/engineFile';
import RizinWorker from './rizin.worker.ts?worker';
import type { LoadedRuntime, RizinControl, RizinOutbound } from './rizinProtocol';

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
  profile?: { version: string; variant: string; sessionAbi?: number; build: string };
  // asked at every point where a running command can stop.
  breakRequested?: () => boolean;
  _printHandler?: (text: string) => void;
  _printErrHandler?: (text: string) => void;
}

export interface LoadProgress {
  phase: 'initializing' | 'downloading' | 'processing' | 'ready' | 'error';
  progress: number;
  message: string;
}

export type ProgressCallback = (progress: LoadProgress) => void;

export function destroyRizinWorker(worker: Worker | null | undefined): void {
  worker?.terminate();
}

// what the first worker loaded, for those after it.
let runtime: LoadedRuntime | undefined;

export async function createRizinWorker(
  options: {
    onProgress?: ProgressCallback;
    signal?: AbortSignal;
    // shown by the developer tools of the browser.
    name?: string;
  } = {}
): Promise<Worker> {
  const { onProgress, signal, name } = options;
  signal?.throwIfAborted();

  return new Promise<Worker>((resolve, reject) => {
    const w = new RizinWorker({ name });
    let timer: ReturnType<typeof setTimeout>;
    // only silence counts, a slow connection keeps reporting.
    const wait = () => {
      clearTimeout(timer);
      timer = setTimeout(() => fail('Rizin initialization timed out'), 90000);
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
    const handleDecodeError = () => fail('Invalid Rizin initialization response');
    const report = (progress: LoadProgress) => {
      try {
        onProgress?.(progress);
      } catch (error) {
        console.error('Rizin progress notification failed', error);
      }
    };
    const handleMessage = (event: MessageEvent<RizinOutbound>) => {
      const data = event.data;
      if (!('event' in data)) return;
      wait();
      if (data.event === 'progress') {
        report({ phase: data.phase, progress: data.progress, message: data.message });
        if (data.phase === 'error') fail(data.message);
      } else if (data.event === 'runtime') {
        runtime = data.runtime;
      } else if (data.event === 'ready') {
        cleanup();
        resolve(w);
      }
    };

    const handleError = (event: ErrorEvent) => {
      fail(event.message || 'Rizin worker failed to load');
    };

    w.addEventListener('message', handleMessage);
    w.addEventListener('error', handleError);

    w.addEventListener('messageerror', handleDecodeError);
    signal?.addEventListener('abort', abort, { once: true });
    report({ phase: 'initializing', progress: 5, message: 'Loading Rizin module...' });
    const init: RizinControl = { control: 'init', runtime };
    if (signal?.aborted) return;
    try {
      w.postMessage(init);
    } catch (error) {
      fail(error);
    }
  });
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
