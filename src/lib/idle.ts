export function whenIdle(work: () => void, latest = 500): () => void {
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(work, { timeout: latest });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(work, 1);
  return () => clearTimeout(id);
}

export type Work<T> = Generator<void, T, void>;

export function runNow<T>(work: Work<T>): T {
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}

const TURN = 6;

export function runInTurns<T>(work: Work<T>, done: (value: T) => void, idle = false): () => void {
  let stop = () => {};
  const { port1, port2 } = new MessageChannel();
  const turn = () => {
    const end = performance.now() + TURN;
    do {
      const step = work.next();
      if (step.done) {
        port1.close();
        return done(step.value);
      }
    } while (performance.now() < end);
    if (idle) stop = whenIdle(turn);
    else port2.postMessage(null);
  };
  port1.onmessage = turn;
  if (idle) stop = whenIdle(turn);
  else turn();
  return () => {
    stop();
    port1.close();
  };
}
