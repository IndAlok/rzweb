import type { ContainerReader, Listing, Progress, Row } from './containers';

export interface MemberView {
  // the numbers of the files that lead to this list.
  level: number[];
  // absent while the directory is still being read.
  listing?: Listing;
  reading?: Progress;
  // how many files were looked at, until all are.
  looked?: Progress;
  filter: string;
  programs: boolean;
  total: number;
  rows: ReadonlyMap<number, Row>;
  // programs were found after somebody began to use the list, so they are not at the top.
  unsorted: boolean;
  problem?: string;
}

const beginning: MemberView = { level: [], filter: '', programs: false, total: 0, rows: new Map(), unsorted: false };
// how long the first rows wait, so that the programs among them can come first.
const PATIENCE = 250;
const REFRESH = 400;

// what a list of the files in a container shows. the rows come from the worker as they get into view.
export class MemberBrowser {
  view = beginning;
  private readonly listeners = new Set<() => void>();
  private ended = new AbortController();
  private shown: [from: number, to: number] = [0, 50];
  private touched = false;
  private asked = 0;

  constructor(readonly reader: ContainerReader) {}

  listen = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  current = () => this.view;

  private set(next: Partial<MemberView>) {
    this.view = { ...this.view, ...next };
    this.listeners.forEach((listener) => listener());
  }

  close() {
    this.ended.abort();
  }

  // somebody moved in the list. from now on the rows keep their places.
  touch = () => { this.touched = true; };

  // the answer comes when everything is listed, and there is none for a file that is no container.
  // with `search`, known files are looked for in such a file.
  async open(level: number[], search = false): Promise<Listing | undefined> {
    this.ended.abort();
    const { signal } = this.ended = new AbortController();
    this.touched = false;
    this.shown = [0, 50];
    this.set({ ...beginning, level, reading: { done: 0 } });
    let last = Date.now();
    const failed = (error: unknown) => {
      if (!signal.aborted) this.set({ reading: undefined, looked: undefined, problem: (error as Error).message });
    };
    // rows are there before everything is known.
    const refresh = () => {
      if (Date.now() - last < REFRESH) return;
      last = Date.now();
      void (this.touched ? this.fetch() : this.find()).catch(() => undefined);
    };
    try {
      const listing = await this.reader.ask('list', [level, search], { signal, onProgress: (reading) => { this.set({ reading }); refresh(); } });
      this.set({ listing, reading: undefined, looked: listing && { done: 0, total: listing.total } });
      if (listing) this.identify(level, signal, refresh).catch(failed);
      return listing;
    } catch (error) {
      failed(error);
      throw error;
    }
  }

  private async identify(level: number[], signal: AbortSignal, refresh: () => void) {
    const identified = this.reader.ask('identify', [level], { signal, onProgress: (looked) => { this.set({ looked }); refresh(); } });
    await Promise.race([identified, new Promise((resolve) => setTimeout(resolve, PATIENCE))]);
    if (!this.touched) await this.find();
    await identified;
    this.set({ looked: undefined, unsorted: this.touched });
    if (this.touched) await this.fetch();
    else await this.find();
  }

  async search(wanted: { filter?: string; programs?: boolean }) {
    this.set(wanted);
    this.shown = [0, 50];
    await this.find();
  }

  async sort() {
    this.set({ unsorted: false });
    await this.find();
  }

  show(from: number, to: number) {
    this.shown = [from, to];
    const { rows, total } = this.view;
    for (let i = from; i < Math.min(to, total); i++) if (!rows.has(i)) return void this.fetch().catch(() => undefined);
  }

  // the old rows stay until the new ones are there.
  private async find() {
    const { signal } = this.ended;
    const { level, filter, programs } = this.view;
    const asked = ++this.asked;
    const total = await this.reader.ask('find', [level, { filter, programs }], { signal });
    if (asked !== this.asked) return;
    await this.fetch(total);
  }

  private async fetch(total?: number) {
    const { signal } = this.ended;
    const asked = this.asked;
    const [from, to] = this.shown;
    const found = await this.reader.ask('rows', [this.view.level, from, to], { signal });
    if (asked !== this.asked) return;
    const rows = new Map(total === undefined ? this.view.rows : undefined);
    found.forEach((row, i) => rows.set(from + i, row));
    this.set({ rows, total: total ?? this.view.total });
  }
}
