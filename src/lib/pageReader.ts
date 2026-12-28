export interface PageSource<T> {
  total: number;
  size: number;
  first: readonly T[];
  read: (page: number, signal: AbortSignal, pages: number) => Promise<readonly T[]>;
  together?: number;
  ahead?: boolean;
}

export interface Pages<T> {
  total: number;
  size: number;
  here: ReadonlyMap<number, readonly T[]>;
  want: (pages: number[]) => void;
  all: (signal?: AbortSignal) => Promise<readonly T[] | null>;
}

const SHOW = 300;

export function pageReader<T>({ total, size, first, read, ahead = false, together = 1 }: PageSource<T>) {
  const count = Math.ceil(total / size);
  let here: Pages<T>['here'] = new Map([[0, first]]);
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
  const drop = () => {
    if (reading && !every() && !awaited(reading)) reading.abort.abort();
  };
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
