// how many rows of a list go to the page at once. 100,000 in one message would hold it for a quarter of a second.
const ROWS = 2000;

type Fields = Record<string, unknown>;

// where a value belongs in its message. the page still has the same ones.
export interface CutLists { lists?: { path: string[]; same: boolean }[] }
export interface ListPart { list: number; rows: unknown[] }

const isFields = (value: unknown): value is Fields => !!value && Object.getPrototypeOf(value) === Object.prototype;

// the name of a list or a group of facts inside of an analysis.
function nameOf(path: string[]) {
  const at = path.indexOf('analysis') + 1;
  return at && at < path.length ? path.slice(at).join('.') : null;
}

const isDeep = (path: string[]) => path.length > 1 && path[path.length - 1] !== 'analysis';

// a copy with another value at one place.
function put(fields: Fields, [key, ...rest]: string[], value: unknown): Fields {
  return { ...fields, [key]: rest.length ? put(fields[key] as Fields, rest, value) : value };
}

export class ListSender {
  private sent: Record<string, unknown> = {};

  // the parts that go first, and the message without its long lists and without what the page has.
  cut<T extends object>(message: T): { parts: ListPart[]; message: T & CutLists } {
    const lists: NonNullable<CutLists['lists']> = [];
    const parts: ListPart[] = [];
    let rest = message as Fields;
    const visit = (fields: Fields, path: string[]) => {
      for (const [key, value] of Object.entries(fields)) {
        const rows = Array.isArray(value);
        if (!rows && !isFields(value)) continue;
        const here = [...path, key];
        const name = nameOf(here);
        const same = !!name && this.sent[name] === value && !(rows && !value.length);
        if (name) this.sent[name] = value;
        if (!same && (!rows || value.length <= ROWS)) {
          if (!rows && !isDeep(path)) visit(value, here);
          continue;
        }
        const all = value as unknown[];
        if (!same) for (let i = 0; i < all.length; i += ROWS) parts.push({ list: lists.length, rows: all.slice(i, i + ROWS) });
        lists.push({ path: here, same });
        rest = put(rest, here, []);
      }
    };
    visit(rest, []);
    return { parts, message: (lists.length ? { ...rest, lists } : message) as T & CutLists };
  }
}

export class ListReceiver {
  private kept: Record<string, unknown> = {};
  private parts: unknown[][] = [];

  add({ list, rows }: ListPart) {
    const all = this.parts[list] ??= [];
    for (const row of rows) all.push(row);
  }

  join<T extends CutLists>(message: T): T {
    let whole = message as Fields;
    message.lists?.forEach(({ path, same }, i) => {
      whole = put(whole, path, same ? this.kept[nameOf(path)!] : this.parts[i]);
    });
    this.parts = [];
    this.keep(whole, []);
    return whole as T;
  }

  private keep(fields: Fields, path: string[]) {
    for (const [key, value] of Object.entries(fields)) {
      const here = [...path, key];
      const name = nameOf(here);
      if (name) this.kept[name] = value;
      if (isFields(value) && !isDeep(path)) this.keep(value, here);
    }
  }
}
