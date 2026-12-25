import type { GraphShape } from './layout';
import type { Drawing } from './layout.worker';
import LayoutWorker from './layout.worker?worker';

// a worker that has nothing to do waits here for the next graph.
let idle: Worker | null = null;

// opens the worker before the first graph is known.
export function prepareLayout() {
  try {
    idle ??= new LayoutWorker();
  } catch {
    // the first layout reports it.
  }
}

// lays a graph out beside the page. the function that comes back stops it, so another graph never waits for this one.
export function startLayout(shape: GraphShape, done: (drawing: Drawing) => void, failed: () => void): () => void {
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
    else idle = worker;
    worker = null;
    done(data);
  };
  worker.onerror = event => {
    event.preventDefault();
    stop();
    failed();
  };
  worker.postMessage(shape);
  return stop;
}
