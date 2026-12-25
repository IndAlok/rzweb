import { bandProfile, type BandView } from './band';
import type { BandAnswer, BandQuestion } from './band.worker';
import { runInTurns } from './idle';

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
export function samplesOf(bytes: Uint8Array | Blob, view: BandView, columns: number, signal: AbortSignal): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    let stop: () => void;
    if (bytes instanceof Uint8Array) stop = runInTurns(bandProfile((at, length) => bytes.subarray(at, at + length), view, columns), resolve);
    else {
      const reader = worker ??= start();
      const id = ++last;
      waiting.set(id, { resolve, reject });
      reader.postMessage({ id, file: bytes, view, columns } satisfies BandQuestion);
      stop = () => { if (waiting.delete(id)) reader.postMessage({ id }); };
    }
    signal.addEventListener('abort', () => {
      stop();
      reject(new DOMException('Nobody waits any more.', 'AbortError'));
    });
  });
}
