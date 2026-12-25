// how many rows of a list go to the page at once. 100,000 in one message would hold it for a quarter of a second.
const ROWS = 2000;

type Fields = Record<string, unknown>;

// where a list belongs in its message. the page still has the same ones.
export interface CutLists { lists?: { path: string[]; same: boolean }[] }
export interface ListPart { list: number; rows: unknown[] }

const isFields = (value: unknown): value is Fields => !!value && Object.getPrototypeOf(value) === Object.prototype;

function* listsOf(fields: Fields, path: string[] = []): Generator<{ path: string[]; rows: unknown[] }> {
  for (const [key, value] of Object.entries(fields)) {
    if (Array.isArray(value)) yield { path: [...path, key], rows: value };
    else if (isFields(value) && path.length < 2) yield* listsOf(value, [...path, key]);
  }
}

// a copy with another value at one place.
function put(fields: Fields, [key, ...rest]: string[], value: unknown): Fields {
  return { ...fields, [key]: rest.length ? put(fields[key] as Fields, rest, value) : value };
}

const ofAnalysis = (path: string[]) => path[path.length - 2] === 'analysis';

export class ListSender {
  private sent: Record<string, unknown[]> = {};

  // the parts that go first, and the message without its long lists.
  cut<T extends object>(message: T): { parts: ListPart[]; message: T & CutLists } {
    const lists: NonNullable<CutLists['lists']> = [];
    const parts: ListPart[] = [];
    let rest = message as Fields;
    for (const { path, rows } of listsOf(rest)) {
      const name = path[path.length - 1];
      const same = ofAnalysis(path) && rows.length > 0 && this.sent[name] === rows;
      if (ofAnalysis(path)) this.sent[name] = rows;
      if (!same && rows.length <= ROWS) continue;
      if (!same) for (let i = 0; i < rows.length; i += ROWS) parts.push({ list: lists.length, rows: rows.slice(i, i + ROWS) });
      lists.push({ path, same });
      rest = put(rest, path, []);
    }
    return { parts, message: (lists.length ? { ...rest, lists } : message) as T & CutLists };
  }
}

export class ListReceiver {
  private kept: Record<string, unknown[]> = {};
  private parts: unknown[][] = [];

  add({ list, rows }: ListPart) {
    const all = this.parts[list] ??= [];
    for (const row of rows) all.push(row);
  }

  join<T extends CutLists>(message: T): T {
    let whole = message as Fields;
    message.lists?.forEach(({ path, same }, i) => {
      whole = put(whole, path, same ? this.kept[path[path.length - 1]] : this.parts[i]);
    });
    this.parts = [];
    for (const { path, rows } of listsOf(whole)) if (ofAnalysis(path)) this.kept[path[path.length - 1]] = rows;
    return whole as T;
  }
}
