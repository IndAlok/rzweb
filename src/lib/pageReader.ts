export interface PageSource<T> {
  total: number;
  size: number;
  // the first page.
  first: readonly T[];
  read: (page: number, signal: AbortSignal) => Promise<readonly T[]>;
  // goes on with the other pages while nobody asks for one.
  ahead?: boolean;
}

// a long list that is read page by page, as a table takes it.
export interface Pages<T> {
  total: number;
  size: number;
  // the pages that are here, by their number.
  here: ReadonlyMap<number, readonly T[]>;
  // asks for these, the nearest first. the ones asked for before are not needed any more.
  want: (pages: number[]) => void;
  // reads all of them. null when that was stopped, or one could not be read.
  // left out where it takes too long. a filter, an order and an export then take the rows that are here.
  all?: (signal?: AbortSignal) => Promise<readonly T[] | null>;
}

// how often a list that is read to its end shows what came in.
const SHOW = 300;

// reads the pages of a long result one after the other, those that someone looks at first.
export function pageReader<T>({ total, size, first, read, ahead = false }: PageSource<T>) {
  const count = Math.ceil(total / size);
  let here: Pages<T>['here'] = new Map([[0, first]]);
  // what the list was told last. others are here, but nobody waits for them.
  let shown = here;
  let shownAt = 0;
  let wanted: number[] = [];
  let reading: { page: number; abort: AbortController } | null = null;
  let going = false;
  const waiting = new Set<(complete: boolean) => void>();
  let listener = () => {};

  const show = () => {
    shown = here;
    shownAt = performance.now();
    listener();
  };
  const complete = () => here.size >= count;
  const every = () => going || waiting.size > 0;
  const settle = (complete: boolean) => {
    const told = [...waiting];
    waiting.clear();
    for (const tell of told) tell(complete);
  };
  // drops the page that is being read when nobody waits for it.
  const drop = () => {
    if (reading && !every() && !wanted.includes(reading.page)) reading.abort.abort();
  };
  // the pages that are here stay.
  const stop = () => {
    wanted = [];
    going = false;
    settle(false);
    drop();
  };
  const missing = () => {
    const page = wanted.find(page => !here.has(page));
    if (page !== undefined || !every()) return page;
    for (let page = 0; page < count; page++) if (!here.has(page)) return page;
  };
  const run = async () => {
    if (reading) return;
    for (let page = missing(); page !== undefined; page = missing()) {
      const abort = new AbortController();
      reading = { page, abort };
      try {
        const rows = await read(page, abort.signal);
        if (!abort.signal.aborted) {
          here = new Map(here).set(page, rows);
          if (complete() || wanted.includes(page) || (waiting.size && performance.now() - shownAt > SHOW)) show();
        }
      } catch {
        // whoever reads has told why.
        if (!abort.signal.aborted) stop();
      }
      reading = null;
    }
    if (complete()) settle(true);
  };

  return {
    here: () => shown,
    listen: (tell: () => void) => {
      listener = tell;
      return () => { listener = () => {}; };
    },
    start: () => {
      going = ahead;
      void run();
    },
    stop,
    want: (pages: number[]) => {
      wanted = pages;
      if (here !== shown && pages.some(page => here.has(page))) show();
      drop();
      void run();
    },
    all: async (signal?: AbortSignal): Promise<readonly T[] | null> => {
      const done = complete() || await new Promise<boolean>(resolve => {
        waiting.add(resolve);
        signal?.addEventListener('abort', () => {
          if (!waiting.delete(resolve)) return;
          resolve(false);
          drop();
        });
        void run();
      });
      return done ? Array.from({ length: count }, (_, page) => here.get(page)!).flat() : null;
    },
  };
}
