import type { ContainerReader, Growth, Listing, Progress, Row } from './containers';

export interface MemberView {
  level: number[];
  listing?: Listing;
  reading?: Progress;
  looked?: Progress;
  filter: string;
  programs: boolean;
  total: number;
  rows: ReadonlyMap<number, Row>;
  cursor: number;
  chosen: ReadonlyMap<number, Row>;
  unsorted: boolean;
  problem?: string;
}

const beginning: MemberView = { level: [], filter: '', programs: false, total: 0, rows: new Map(), cursor: 0, chosen: new Map(), unsorted: false };
const PATIENCE = 250;
const REFRESH = 400;

export class MemberBrowser {
  view = beginning;
  private readonly listeners = new Set<() => void>();
  private ended = new AbortController();
  private shown: [from: number, to: number] = [0, 50];
  private touched = false;
  private asked = 0;
  private readonly titles: string[] = [];

  constructor(readonly reader: ContainerReader, private readonly onGrowth: (growth: Growth) => Promise<boolean>) {}

  listen = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  current = () => this.view;
  title = (depth: number) => this.titles[depth];

  private set(next: Partial<MemberView>) {
    this.view = { ...this.view, ...next };
    this.listeners.forEach((listener) => listener());
  }

  close() {
    this.ended.abort();
  }

  kindOf = async ({ kind, index }: Pick<Row, 'kind' | 'index'>) => kind ?? this.reader.ask('look', [this.view.level, index], { signal: this.ended.signal });

  wraps = ({ index }: Pick<Row, 'index'>) => this.reader.ask('wraps', [this.view.level, index], { signal: this.ended.signal }).catch(() => true);

  touch = () => { this.touched = true; };

  move(to: number) {
    this.touch();
    this.set({ cursor: Math.max(0, Math.min(this.view.total - 1, to)) });
  }

  toggle(row: Row) {
    if (row.closed) return;
    this.touch();
    const chosen = new Map(this.view.chosen);
    if (!chosen.delete(row.index)) chosen.set(row.index, row);
    this.set({ chosen });
  }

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
    const refresh = () => {
      if (Date.now() - last < REFRESH) return;
      last = Date.now();
      void (this.touched ? this.fetch() : this.find()).catch(() => undefined);
    };
    try {
      const listing = await this.reader.ask('list', [level, search], { signal, onProgress: (reading) => { this.set({ reading }); refresh(); }, onGrowth: this.onGrowth });
      this.titles[level.length] = listing?.trail[listing.trail.length - 1] ?? this.reader.file.name;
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
    this.set({ ...wanted, cursor: 0 });
    this.shown = [0, 50];
    await this.find();
  }

  async sort() {
    this.set({ unsorted: false, cursor: 0 });
    await this.find();
  }

  show(from: number, to: number) {
    this.shown = [from, to];
    const { rows, total } = this.view;
    for (let i = from; i < Math.min(to, total); i++) if (!rows.has(i)) return void this.fetch().catch(() => undefined);
  }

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
