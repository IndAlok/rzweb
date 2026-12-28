import type { ByteSource } from '../fileBytes.js';
import { ToolError } from '../toolError.js';

export const damaged = (message: string) => new ToolError('open-failed', message);
export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw damaged(message);
}

export const cutOff = 'It ends in the middle. The file is cut off or damaged.';

// a file that gets this large from this little may be made to fill a disk or the memory. it is unpacked only when somebody wants that.
const plenty = (packed: number) => Math.max(2 ** 28, packed * 100);
export const grows = (size: number, packed: number) => size >= plenty(packed);

// all of that would have to be in memory at once.
export class Growth extends ToolError {
  constructor(readonly size: number, readonly packed: number) {
    super('too-large', 'Unpacking this file takes a lot of memory.');
  }
}

// whether somebody wants that, for the step that runs now.
export let agreed = false;

// the same work for somebody who wants that.
export function* agreeing<T, R>(work: Generator<T, R, void>): Generator<T, R, void> {
  for (;;) {
    let step;
    const before = agreed;
    agreed = true;
    try {
      step = work.next();
    } finally {
      agreed = before;
    }
    if (step.done) return step.value;
    yield step.value;
  }
}

// a source that is still being unpacked knows its end late.
export interface Unpacked extends ByteSource {
  // its end is known and near.
  readonly known: boolean;
  // its size can be told without unpacking it.
  readonly sized: boolean;
  // how large the file is that all of it comes from.
  readonly origin: number;
  reaches(end: number): boolean;
  // the end of the block that a place lies in. that much is unpacked at once.
  until(at: number): number;
  // gives control back again and again while it unpacks up to a place.
  seek(at: number): Generator<undefined, void, void>;
}

// a file that is unpacked without asking.
export const SMALL = 1 << 24;

export const isUnpacked = (source: ByteSource): source is Unpacked => 'reaches' in source;

export const reaches = (source: ByteSource, end: number) => isUnpacked(source) ? source.reaches(end) : end <= source.size;

// undefined when only unpacking all of it can tell.
export const sizeOf = (source: ByteSource) => isUnpacked(source) && !source.sized ? undefined : source.size;

export const originOf = (source: ByteSource & { origin?: number }) => source.origin ?? source.size;

export const untilOf = (source: ByteSource, at: number) => isUnpacked(source) ? source.until(at) : source.size;

export function* seek(source: ByteSource, at: number): Generator<undefined, void, void> {
  if (isUnpacked(source)) yield* source.seek(at);
}

// both in short steps, when only unpacking can tell.
export function* reaching(source: ByteSource, end: number): Generator<undefined, boolean, void> {
  if (end && sizeOf(source) === undefined) yield* seek(source, end - 1);
  return reaches(source, end);
}
export function* wholeSize(source: ByteSource): Generator<undefined, number, void> {
  if (sizeOf(source) === undefined) yield* seek(source, Number.MAX_SAFE_INTEGER);
  return source.size;
}

// a stretch of a source. nobody may write into what it gives.
export function bytesOf(source: ByteSource, at = 0, size = source.size - at): Uint8Array {
  check(at >= 0 && size >= 0 && reaches(source, at + size), cutOff);
  if (source.data) return source.data.subarray(at, at + size);
  const bytes = new Uint8Array(size);
  source.read(at, bytes);
  return bytes;
}

// the last bytes, when they can be had without unpacking a lot.
export function lastBytes(source: ByteSource, size: number) {
  if (isUnpacked(source) && !source.known) return undefined;
  return source.size < size ? undefined : bytesOf(source, source.size - size, size);
}

export function part(source: ByteSource, at: number, size: number): ByteSource {
  const common = { size, read: (from: number, target: Uint8Array) => source.read(at + from, target) };
  if (isUnpacked(source)) {
    const { origin } = source;
    return {
      ...common, known: size <= SMALL, sized: true, origin, reaches: (end: number) => end <= size,
      until: (place: number) => Math.min(size, source.until(at + place) - at), seek: (place: number) => source.seek(at + place),
    } as Unpacked;
  }
  check(at >= 0 && size >= 0 && at + size <= source.size, cutOff);
  return { ...common, origin: originOf(source), data: source.data?.subarray(at, at + size), blob: source.blob?.slice(at, at + size) } as ByteSource;
}

export const viewOf = ({ buffer, byteOffset, byteLength }: Uint8Array) => new DataView(buffer, byteOffset, byteLength);

export function sameText(bytes: Uint8Array, text: string, at = 0) {
  if (at + text.length > bytes.length) return false;
  for (let i = 0; i < text.length; i++) if (bytes[at + i] !== text.charCodeAt(i)) return false;
  return true;
}

// a piece without bytes gives control back.
export const nothing = new Uint8Array(0);

// so many zeros in a packed file are its end.
const ENDLESS = 1 << 26;

// reads a source from front to back.
export class Input {
  bytes = new Uint8Array(0);
  at = 0;
  end = 0;
  // where the last stream ended that was read as a whole.
  complete = 0;
  // how much was read since something came out. it counts only where somebody sets it back.
  quiet = -Infinity;
  private over = false;
  private next: number;
  // most members are only looked at, so the first piece is a small one.
  private step = 4096;

  // it reads up to `most` bytes at once.
  constructor(readonly source: ByteSource, start = 0, private readonly stop?: number, private readonly most = 1 << 18) {
    this.next = start;
  }

  get position() {
    return this.next - this.end + this.at;
  }

  set position(at: number) {
    this.next = at;
    this.at = this.end = 0;
  }

  get left() {
    return (this.stop ?? this.source.size) - this.position;
  }

  get done() {
    return this.over || this.at === this.end && !this.refill();
  }

  // false at the end.
  refill() {
    const { source, next, step, stop } = this;
    const size = stop === undefined && reaches(source, next + step) ? step : Math.min(step, (stop ?? source.size) - next);
    if (size <= 0) return false;
    check((this.quiet += size) <= 1 << 22, 'A long part of it holds nothing. The file is damaged.');
    this.bytes = bytesOf(source, next, size) as Uint8Array<ArrayBuffer>;
    this.next += size;
    this.at = 0;
    this.end = size;
    this.step = Math.min(step * 4, this.most);
    return true;
  }

  // a decoder that looked ahead gives back what it did not need.
  back(count: number) {
    if (count <= this.at) this.at -= count;
    else this.position -= count;
  }

  byte() {
    if (this.at === this.end && !this.refill()) throw damaged(cutOff);
    return this.bytes[this.at++];
  }

  u16() {
    return this.byte() | this.byte() << 8;
  }

  u32() {
    return (this.u16() | this.u16() << 16) >>> 0;
  }

  take(size: number) {
    if (this.end - this.at >= size) return this.bytes.subarray(this.at, this.at += size);
    const { position } = this;
    check(this.stop === undefined || position + size <= this.stop, cutOff);
    const bytes = bytesOf(this.source, position, size);
    this.position = position + size;
    return bytes;
  }

  // past a part that nobody needs.
  jump(size: number) {
    if (size <= this.end - this.at) this.at += size;
    else this.position += size;
  }

  // the same, and gives control back while that part is unpacked.
  *skip(size: number): Chunks {
    for (const _ of seek(this.source, this.position + size)) yield nothing;
    this.jump(size);
  }

  // fewer at the end of the file.
  some(size: number) {
    if (this.end - this.at >= size) return this.take(size);
    const bytes = new Uint8Array(size);
    let filled = 0;
    while (filled < size && !this.done) bytes[filled++] = this.byte();
    return bytes.subarray(0, filled);
  }

  // jumps over zeros and says how many there were.
  *zeros(): Generator<Uint8Array, number, void> {
    const { quiet } = this;
    this.quiet = -Infinity;
    let count = 0;
    while (!this.done) {
      const { bytes, at, end } = this;
      while (this.at < end && !bytes[this.at]) this.at++;
      count += this.at - at;
      if (this.at < end) break;
      this.over = count >= ENDLESS && isUnpacked(this.source);
      if (this.over) count = ENDLESS;
      yield nothing;
    }
    this.quiet = quiet;
    return count;
  }

  // whether another part follows. zeros can stand in front of it, and at the very end.
  *more(): Generator<Uint8Array, boolean, void> {
    yield* this.zeros();
    return !this.done;
  }

  *pieces(size: number): Chunks {
    for (let left = size; left > 0;) {
      check(!this.done, cutOff);
      const piece = this.bytes.subarray(this.at, Math.min(this.end, this.at + left));
      this.at += piece.length;
      left -= piece.length;
      yield piece;
    }
  }
}

// bytes in the order in which they lie in a file. each piece is good until the next one is asked for.
export type Chunks = Generator<Uint8Array, void, void>;

// how much a decoder may write before it hands it on.
export const CHUNK = 1 << 18;

// what a decoder has written. it is a ring that holds as much as later parts can point back to,
// and takes no more memory than the file really fills.
export class Output {
  bytes: Uint8Array;
  at = 0;
  private size: number;
  // how much came before the present round of the ring.
  private before = 0;
  private given = 0;
  // many files are only looked at, so the first piece is a small one.
  private enough = 4096;

  // `packed` is the size of the file that all of it comes from.
  constructor(readonly history: number, expected = 4096, private readonly packed = Infinity) {
    this.size = history + 2 * CHUNK;
    this.bytes = new Uint8Array(Math.min(this.size, Math.max(512, Math.min(expected, 1 << 16))));
  }

  // everything that was ever written.
  get total() {
    return this.before + this.at;
  }

  // how much more it takes until it is worth handing on.
  get room() {
    return this.enough + this.given - this.total;
  }

  get full() {
    return this.room <= 0;
  }

  // called at the end of the ring.
  private turn() {
    const { length } = this.bytes;
    // hardly anything that grows this much points back further than that.
    const size = agreed ? this.size : Math.min(this.size, plenty(this.packed) + 2 * CHUNK);
    if (length >= size) {
      this.size = length;
      this.before += length;
      this.at = 0;
      return;
    }
    let larger;
    try {
      larger = new Uint8Array(length * 4 > size ? size : length * 2);
    } catch {
      throw new ToolError('too-large', `Unpacking this file takes more than ${Math.floor(length / 2 ** 20)} MiB of memory, and there is no more.`);
    }
    larger.set(this.bytes);
    this.bytes = larger;
  }

  put(byte: number) {
    if (this.at === this.bytes.length) this.turn();
    this.bytes[this.at++] = byte;
  }

  copy(distance: number, length: number) {
    if (distance < 1 || distance > this.history || distance > this.total)
      throw damaged('Its packed data refers to bytes that do not exist. The file is damaged.');
    // only a ring that came round can have lost it.
    if (this.before && distance > this.bytes.length) throw new Growth(this.total, this.packed);
    while (length > 0) {
      if (this.at === this.bytes.length) this.turn();
      const { bytes, at } = this;
      const from = at >= distance ? at - distance : at - distance + bytes.length;
      const count = Math.min(length, bytes.length - at, bytes.length - from);
      if (count > 32 && (from + count <= at || from > at)) bytes.copyWithin(at, from, from + count);
      else for (let i = 0; i < count; i++) bytes[at + i] = bytes[from + i];
      this.at = at + count;
      length -= count;
    }
  }

  append(data: Uint8Array) {
    for (let done = 0; done < data.length;) {
      if (this.at === this.bytes.length) this.turn();
      const piece = data.subarray(done, done + this.bytes.length - this.at);
      this.bytes.set(piece, this.at);
      this.at += piece.length;
      done += piece.length;
    }
  }

  // the byte that was written this many places ago, 0 before the beginning.
  back(distance: number) {
    const at = this.at - distance;
    return at >= 0 ? this.bytes[at] : this.before ? this.bytes[at + this.bytes.length] : 0;
  }

  // what was not handed on yet.
  *take(): Chunks {
    const size = this.total - this.given;
    this.given = this.total;
    this.enough = CHUNK;
    if (!size) return;
    const from = this.at - size;
    if (from < 0) yield this.bytes.subarray(from + this.bytes.length);
    if (this.at) yield this.bytes.subarray(Math.max(0, from), this.at);
  }
}
