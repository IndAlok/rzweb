import type { AnalysisPlan } from '../../../mcp/src/passes';
import { ask, askBytes, askJson, checkSize, ServerError, serverState } from './client';

export interface OnlineResult {
  state: 'done';
  // false when only the first stages fit into the limits of the server.
  complete: boolean;
  depth: number;
  functions: number;
  references: number;
  coverage?: number;
  // the server has said that nothing of it is left there.
  deleted: boolean;
}

export type OnlineProgress = { state: 'sending'; size: number } | { state: 'waiting'; place: number }
  | { state: 'running'; message: string; progress: number } | { state: 'silent' };

type Answer = Exclude<OnlineProgress, { state: 'sending' | 'silent' }> | Omit<OnlineResult, 'deleted'> | { state: 'failed'; code: string; message: string };

interface Options {
  signal: AbortSignal;
  onProgress: (progress: OnlineProgress) => void;
}

// a connection may be gone for this long.
const silence = 60_000;

const pause = (signal: AbortSignal) => new Promise<void>(done => {
  const end = () => { clearTimeout(timer); signal.removeEventListener('abort', end); done(); };
  const timer = setTimeout(end, 1000);
  signal.addEventListener('abort', end);
});

async function finished(path: string, { signal, onProgress }: Options) {
  let heard = Date.now();
  let tries = 5;
  for (;;) {
    try {
      const answer = await askJson<Answer>(path, { signal });
      heard = Date.now();
      if (answer.state === 'failed') throw new ServerError(answer.message, answer.code);
      if (answer.state === 'done') {
        tries--;
        const { data } = await askBytes(path + '/result', { signal }).finally(() => { heard = Date.now(); });
        return { ...answer, project: data };
      }
      onProgress(answer);
    } catch (error) {
      if (!(error instanceof ServerError) || error.code !== 'unavailable' || !tries || Date.now() - heard > silence) throw error;
      onProgress({ state: 'silent' });
    }
    await pause(signal);
    signal.throwIfAborted();
  }
}

// what the open file has to answer.
interface OpenFile {
  exportForAnalysis: () => PromiseLike<{ data: Blob; runtimeKey?: string }>;
  takeAnalysis: (project: Uint8Array, depth: number, wanted: number) => PromiseLike<unknown>;
}

// the program and its result are deleted there as soon as this ends, however it ends.
export async function analyzeOnline(
  instance: OpenFile, plan: AnalysisPlan, options: Options,
): Promise<OnlineResult> {
  const { signal, onProgress } = options;
  const { runtime, file_limit_mb: limit } = await serverState(signal);
  const { data, runtimeKey } = await instance.exportForAnalysis();
  if (!runtime || runtime !== runtimeKey) {
    throw new ServerError('The online server has another version of the engine, so its result could differ. Nothing was sent. Analyze in the browser, or try again later.', 'unsupported');
  }
  checkSize(data.size, limit, 'This program with its project');
  onProgress({ state: 'sending', size: data.size });
  const { id } = await askJson<{ id: string }>('/jobs?plan=' + encodeURIComponent(JSON.stringify(plan)), { method: 'POST', body: data, signal });
  const path = '/jobs/' + id;
  let deleted = false;
  let result: Omit<OnlineResult, 'deleted'>;
  try {
    const { project, ...found } = await finished(path, options);
    signal.throwIfAborted();
    await instance.takeAnalysis(project, found.depth, plan.depth ?? found.depth);
    result = found;
  } finally {
    // without this the server deletes both by itself when nobody asks for them any more.
    deleted = await ask(path, { method: 'DELETE', keepalive: true }).then(() => true, () => false);
  }
  return { ...result, deleted };
}
