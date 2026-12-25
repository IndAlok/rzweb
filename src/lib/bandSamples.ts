import { bandProfile, type BandView } from './band';
import type { BandAnswer, BandQuestion } from './band.worker';
import { runNow } from './idle';

interface Waiting { resolve: (values: Float32Array) => void; reject: (reason: Error) => void }

const waiting = new Map<number, Waiting>();
let worker: Worker | null = null;
let last = 0;

function start() {
  const reader = new Worker(new URL('./band.worker.ts', import.meta.url), { type: 'module', name: 'band' });
  reader.onmessage = ({ data: { id, values } }: MessageEvent<BandAnswer>) => {
    if (values) waiting.get(id)?.resolve(values);
    else waiting.get(id)?.reject(new Error('The file could not be read.'));
    waiting.delete(id);
  };
  reader.onerror = event => {
    event.preventDefault();
    worker = null;
    waiting.forEach(({ reject }) => reject(new Error(event.message)));
    waiting.clear();
  };
  return reader;
}

// how full the bytes below each column are. each part of a file on the disk is a call that stops the page, so a worker reads it.
export async function samplesOf(bytes: Uint8Array | Blob, view: BandView, columns: number, signal: AbortSignal): Promise<Float32Array> {
  if (bytes instanceof Uint8Array) return runNow(bandProfile((at, length) => bytes.subarray(at, at + length), view, columns));
  return new Promise((resolve, reject) => {
    const reader = worker ??= start();
    const id = ++last;
    waiting.set(id, { resolve, reject });
    reader.postMessage({ id, file: bytes, view, columns } satisfies BandQuestion);
    signal.addEventListener('abort', () => {
      if (!waiting.delete(id)) return;
      reader.postMessage({ id });
      reject(new DOMException('Nobody waits any more.', 'AbortError'));
    });
  });
}
