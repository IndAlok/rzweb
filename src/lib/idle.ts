// runs work when the page has nothing else to do. gives back a way to call it off.
export function whenIdle(work: () => void, latest = 500): () => void {
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(work, { timeout: latest });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(work, 1);
  return () => clearTimeout(id);
}

// long work in small pieces. it stops at each yield if the page needs a turn.
export type Work<T> = Generator<void, T, void>;

export function runNow<T>(work: Work<T>): T {
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}

// the longest that such work holds up a key or a frame, in milliseconds.
const TURN = 6;

// goes on with work until it is done, and gives the page a turn in between. gives back a way to call it off.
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
