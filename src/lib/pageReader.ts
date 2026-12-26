export interface PageSource<T> {
  total: number;
  size: number;
  // the first page.
  first: readonly T[];
  // the rows of this page, and of the ones behind it when several are asked for.
  read: (page: number, signal: AbortSignal, pages: number) => Promise<readonly T[]>;
  // how many pages one read brings when all are needed, for a source that starts over with each.
  together?: number;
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
  all: (signal?: AbortSignal) => Promise<readonly T[] | null>;
}

// how often a list that is read to its end shows what came in.
const SHOW = 300;

// reads the pages of a long result one after the other, those that someone looks at first.
export function pageReader<T>({ total, size, first, read, ahead = false, together = 1 }: PageSource<T>) {
  const count = Math.ceil(total / size);
  let here: Pages<T>['here'] = new Map([[0, first]]);
  // what the list was told last. others are here, but nobody waits for them.
  let shown = here;
  let shownAt = 0;
  let wanted: number[] = [];
  let reading: { page: number; pages: number; abort: AbortController } | null = null;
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
  const awaited = ({ page, pages }: { page: number; pages: number }) => wanted.some(at => at >= page && at < page + pages);
  // drops the page that is being read when nobody waits for it.
  const drop = () => {
    if (reading && !every() && !awaited(reading)) reading.abort.abort();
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
      let pages = 1;
      if (!wanted.includes(page)) while (pages < together && page + pages < count && !here.has(page + pages)) pages++;
      reading = { page, pages, abort };
      try {
        const rows = await read(page, abort.signal, pages);
        if (!abort.signal.aborted) {
          const more = new Map(here);
          for (let i = 0; i < pages; i++) more.set(page + i, rows.slice(i * size, (i + 1) * size));
          here = more;
          if (complete() || awaited({ page, pages }) || (waiting.size && performance.now() - shownAt > SHOW)) show();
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
