export interface FilePiece {
  bytes: Uint8Array;
  // what the opened file has in this place, where that is something else.
  before?: Uint8Array;
}

const BLOCK = 16384;
// a view needs two, and a way back should find the last ones.
const KEPT = 32;
// a drag of the scrollbar has to rest this long before anything is read, or go on for as long as the second.
const REST = 60;
const PATIENCE = 250;

interface Block extends FilePiece { stale: boolean }

// the bytes around a view. one question is open at a time, and the next one asks for what is shown by then.
export class ByteBlocks {
  failure: string | null = null;
  // something has come back, bytes or a failure.
  answered = false;
  private blocks = new Map<number, Block>();
  private first = 0;
  private last = -1;
  private held: number[] = [];
  private asked: { stale: boolean } | null = null;
  private waiting: ReturnType<typeof setTimeout> | undefined;
  private dragged = 0;

  constructor(
    private readonly read: (at: number, length: number) => Promise<FilePiece>,
    private size: number,
    private readonly tell: () => void,
  ) {}

  // what the view shows now, up to the byte before to.
  show(from: number, to: number, byDrag = false) {
    const [first, last] = [Math.floor(from / BLOCK), Math.floor(Math.max(from, Math.min(to, this.size) - 1) / BLOCK)];
    if (first === this.first && last === this.last) return;
    const far = first > this.last + 1 || last < this.first - 1;
    [this.first, this.last, this.failure] = [first, last, null];
    if (byDrag && (far || this.waiting)) {
      this.dragged ||= performance.now();
      const patience = Math.max(0, this.dragged + PATIENCE - performance.now());
      clearTimeout(this.waiting);
      this.waiting = setTimeout(this.ask, Math.min(REST, patience));
    } else this.ask();
  }

  // bytes that are needed wherever the view is.
  hold(from: number, to: number) {
    this.held = [...new Set([from, Math.max(from, Math.min(to, this.size) - 1)].map(at => Math.floor(at / BLOCK)))];
    if (!this.waiting && this.held.some(this.missing)) this.ask();
  }

  // the file has other bytes now. the ones on screen stay until the new ones are here.
  renew(size: number) {
    this.size = size;
    if (this.asked) this.asked.stale = true;
    for (const block of this.blocks.values()) block.stale = true;
    this.retry();
  }

  retry() {
    this.failure = null;
    this.ask();
  }

  // shows bytes that are on their way into the file. what is read next has the last word.
  put(at: number, bytes: Uint8Array) {
    if (this.asked) this.asked.stale = true;
    bytes.forEach((byte, i) => {
      const index = Math.floor((at + i) / BLOCK);
      const block = this.blocks.get(index);
      const column = at + i - index * BLOCK;
      if (!block || column >= block.bytes.length) return;
      block.before ??= block.bytes.slice();
      block.bytes[column] = byte;
    });
    this.tell();
  }

  // the bytes of a range that lies in what was shown, or null while they are not here.
  piece(from: number, to: number): FilePiece | null {
    const [first, last] = [Math.floor(from / BLOCK), Math.floor((to - 1) / BLOCK)];
    const found = this.blocks.get(first);
    if (!found || from >= to) return null;
    const start = first * BLOCK;
    if (first === last) {
      if (found.bytes.length < to - start) return null;
      return { bytes: found.bytes.subarray(from - start, to - start), before: found.before?.subarray(from - start, to - start) };
    }
    const [left, right] = [this.piece(from, start + BLOCK), this.piece(start + BLOCK, to)];
    if (!left || !right) return null;
    const joined = (one: Uint8Array, two: Uint8Array) => {
      const both = new Uint8Array(one.length + two.length);
      both.set(one);
      both.set(two, one.length);
      return both;
    };
    return {
      bytes: joined(left.bytes, right.bytes),
      before: left.before || right.before ? joined(left.before ?? left.bytes, right.before ?? right.bytes) : undefined,
    };
  }

  stop() {
    clearTimeout(this.waiting);
    this.asked = null;
  }

  private missing = (index: number) => index >= 0 && index * BLOCK < this.size && this.blocks.get(index)?.stale !== false;

  // the blocks of the view, then the one before and the one behind it, then what is held.
  private next(): [number, number] | null {
    let [from, to] = [this.first, this.last];
    while (from <= to && !this.missing(from)) from++;
    while (to > from && !this.missing(to)) to--;
    if (from <= to) return [from, to];
    const beside = [this.last + 1, this.first - 1, ...this.held].find(this.missing);
    return beside === undefined || this.last < 0 ? null : [beside, beside];
  }

  private ask = () => {
    clearTimeout(this.waiting);
    this.waiting = undefined;
    this.dragged = 0;
    const range = this.next();
    if (this.asked || this.failure !== null || !range) return;
    const [from, to] = range;
    const length = Math.min((to + 1) * BLOCK, this.size) - from * BLOCK;
    const question = this.asked = { stale: false };
    this.read(from * BLOCK, length).then(({ bytes, before }) => {
      if (this.asked !== question) return;
      [this.asked, this.answered] = [null, true];
      // a piece that is too short belongs to another state of the file.
      if (bytes.length < length && !question.stale) this.failure = `The file ends at 0x${(from * BLOCK + bytes.length).toString(16)}.`;
      for (let index = from; index <= to; index++) {
        const [start, end] = [(index - from) * BLOCK, (index - from + 1) * BLOCK];
        // an answer from before a change is only better than nothing.
        if (question.stale && this.blocks.has(index)) continue;
        this.blocks.delete(index);
        this.blocks.set(index, { bytes: bytes.subarray(start, end), before: before?.subarray(start, end), stale: question.stale });
      }
      for (const index of this.blocks.keys()) {
        if (this.blocks.size <= KEPT) break;
        if ((index < this.first || index > this.last) && !this.held.includes(index)) this.blocks.delete(index);
      }
      this.tell();
      if (!this.waiting) this.ask();
    }, (error: unknown) => {
      if (this.asked !== question) return;
      [this.asked, this.answered] = [null, true];
      this.failure = error instanceof Error ? error.message : String(error);
      this.tell();
    });
  };
}
