import type { GraphShape } from './layout';
import type { Drawing } from './layout.worker';
import LayoutWorker from './layout.worker?worker';

let idle: Worker | null = null;
const done: { shape: GraphShape; drawing: Drawing }[] = [];
const KEPT = 12;

const alike = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

export const drawingOf = ({ sizes, edges, entry, wide }: GraphShape) => done.find(({ shape: old }) =>
  old.entry === entry && old.wide === wide && alike(old.sizes, sizes) && alike(old.edges, edges))?.drawing;

function rest(worker: Worker) {
  idle = worker;
  // a worker that failed to load would never answer.
  worker.onerror = event => {
    event.preventDefault();
    if (idle === worker) idle = null;
  };
}

export function prepareLayout() {
  try {
    if (!idle) rest(new LayoutWorker());
  } catch {
    // the first layout reports it.
  }
}

// lays out in a worker. the returned function stops it, so another graph never waits.
export function startLayout(shape: GraphShape, laid: (drawing: Drawing) => void, failed: () => void): () => void {
  let worker: Worker | null;
  try {
    worker = idle ?? new LayoutWorker();
  } catch {
    failed();
    return () => undefined;
  }
  idle = null;
  const stop = () => {
    worker?.terminate();
    worker = null;
  };
  worker.onmessage = ({ data }: MessageEvent<Drawing>) => {
    if (idle) worker!.terminate();
    else rest(worker!);
    worker = null;
    done.unshift({ shape, drawing: data });
    done.length = Math.min(done.length, KEPT);
    laid(data);
  };
  worker.onerror = event => {
    event.preventDefault();
    stop();
    failed();
  };
  worker.postMessage(shape);
  return stop;
}
