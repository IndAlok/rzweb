import { ToolError } from './toolError.js';

// reads are synchronous, since the engine asks in the middle of a command.
export interface ByteSource {
  readonly size: number;
  read(at: number, target: Uint8Array): void;
  readonly data?: Uint8Array;
  readonly blob?: Blob;
  readonly path?: string;
}

export const fileGone = (name: string) =>
  new ToolError('file-unavailable', name + ' was changed, moved or deleted while it was open. Open it again.');

// up to this size a file is held in memory and stored whole, as in the first releases.
export const wholeFileBytes = 100 * 1024 * 1024;

export interface FilePart {
  offset: number;
  size: number;
}

export function checkFileSize(size: number) {
  if (!size) throw new ToolError('open-failed', 'An empty file cannot be opened.');
}
export const BLOCK = 4096;
export const CHUNK = 1 << 20;

const inMemory = (data: Uint8Array): ByteSource => ({
  data,
  size: data.length,
  read: (at, target) => target.set(data.subarray(at, at + target.length)),
});

// caches recent blocks and reads ahead of sequential readers. longer reads bypass it.
export function cached(source: ByteSource, block = 1 << 18, count = 256, ahead = 16): ByteSource {
  const kept = new Map<number, Uint8Array>();
  const keep = (index: number, bytes: Uint8Array) => {
    kept.delete(index);
    if (kept.size >= count) kept.delete(kept.keys().next().value!);
    kept.set(index, bytes);
    return bytes;
  };
  let next = -1;
  let run = 1;
  const load = (index: number) => {
    const known = kept.get(index);
    if (known) return keep(index, known);
    run = index === next ? Math.min(run * 2, ahead) : 1;
    const loaded = new Uint8Array(Math.min(run * block, source.size - index * block));
    source.read(index * block, loaded);
    next = index + run;
    // slice, so one block does not keep its neighbours alive.
    for (let i = run - 1; i; i--) if (i * block < loaded.length) keep(index + i, loaded.slice(i * block, (i + 1) * block));
    return keep(index, run > 1 ? loaded.slice(0, block) : loaded);
  };
  return {
    size: source.size,
    read(at, target) {
      if (target.length > block) return source.read(at, target);
      for (let done = 0; done < target.length;) {
        const index = Math.floor((at + done) / block);
        const from = at + done - index * block;
        const part = load(index).subarray(from, from + target.length - done);
        target.set(part, done);
        done += part.length;
      }
    },
  };
}

export function joinBytes(parts: Uint8Array[]) {
  const output = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

export function sameBytes(a: Uint8Array, b: Uint8Array) {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  let at = 0;
  if (!(a.byteOffset % 4) && !(b.byteOffset % 4)) {
    const words = a.length >> 2;
    const left = new Uint32Array(a.buffer, a.byteOffset, words);
    const right = new Uint32Array(b.buffer, b.byteOffset, words);
    for (let i = 0; i < words; i++) if (left[i] !== right[i]) return false;
    at = words * 4;
  }
  for (; at < a.length; at++) if (a[at] !== b[at]) return false;
  return true;
}

export type Piece = { from: number; size: number } | { data: Uint8Array } | { zeros: number };

export function readWhole(source: ByteSource) {
  const data = new Uint8Array(source.size);
  source.read(0, data);
  return data;
}

// a source plus written blocks. past the source's end a file reads as zeros.
// copies are cheap, and writing one never changes another.
export class FileBytes {
  private written = new Map<number, Uint8Array>();
  private own = new Set<number>();
  private kept: number;
  private length: number;

  constructor(readonly source: ByteSource) {
    this.kept = this.length = source.size;
  }

  static of(data: Uint8Array) {
    return new FileBytes(inMemory(data));
  }

  get size() {
    return this.length;
  }

  copy() {
    const file = new FileBytes(this.source);
    file.length = this.length;
    file.kept = this.kept;
    file.written = new Map(this.written);
    this.own.clear();
    return file;
  }

  read(at: number, target: Uint8Array) {
    // fast path: the engine asks for a few bytes very often.
    if (!this.written.size && at + target.length <= this.kept) {
      this.source.read(at, target);
      return target.length;
    }
    const end = at + Math.max(0, Math.min(target.length, this.length - at));
    for (let from = at; from < end;) {
      const index = Math.floor(from / BLOCK);
      const block = this.written.get(index);
      let to = Math.min((index + 1) * BLOCK, end);
      if (block) {
        target.set(block.subarray(from - index * BLOCK, to - index * BLOCK), from - at);
      } else {
        while (to < end && !this.written.has(to / BLOCK)) to = Math.min(to + BLOCK, end);
        const known = Math.max(from, Math.min(to, this.kept));
        if (known > from) this.source.read(from, target.subarray(from - at, known - at));
        target.fill(0, known - at, to - at);
      }
      from = to;
    }
    return end - at;
  }

  slice(start = 0, end = this.length) {
    const from = Math.min(start, this.length);
    const bytes = new Uint8Array(Math.max(0, Math.min(end, this.length) - from));
    this.read(from, bytes);
    return bytes;
  }

  *pieces(): Generator<Piece> {
    let at = 0;
    for (const index of [...[...this.written.keys()].sort((a, b) => a - b), Infinity]) {
      const next = Math.min(index * BLOCK, this.length);
      const known = Math.max(at, Math.min(next, this.kept));
      if (known > at) yield { from: at, size: known - at };
      if (next > known) yield { zeros: next - known };
      if (next < this.length) yield { data: this.written.get(index)!.subarray(0, this.length - next) };
      at = next + BLOCK;
    }
  }

  whole() {
    const { data } = this.source;
    return data && !this.written.size && this.kept === data.length && this.length === data.length ? data : this.slice();
  }

  write(at: number, data: Uint8Array) {
    if (!Number.isSafeInteger(at) || at < 0 || at + data.length > this.length) throw new RangeError('Cannot write outside of the file.');
    for (let done = 0; done < data.length;) {
      const index = Math.floor((at + done) / BLOCK);
      const from = at + done - index * BLOCK;
      const part = data.subarray(done, done + BLOCK - from);
      const complete = !from && (part.length === BLOCK || at + data.length === this.length);
      this.ownBlock(index, complete).set(part, from);
      done += part.length;
    }
    return this;
  }

  private ownBlock(index: number, replaced = false) {
    const block = this.written.get(index);
    if (block && this.own.has(index)) return block;
    const bytes = new Uint8Array(BLOCK);
    if (block) bytes.set(block);
    else if (!replaced) this.read(index * BLOCK, bytes);
    this.written.set(index, bytes);
    this.own.add(index);
    return bytes;
  }

  // the block is never written again, so many places can share it.
  place(index: number, block: Uint8Array) {
    this.written.set(index, block);
    this.own.delete(index);
    return this;
  }

  resize(size: number, fill = 0) {
    const before = this.length;
    this.length = size;
    if (size < before) {
      this.kept = Math.min(this.kept, size);
      for (const index of [...this.written.keys()]) {
        if (index * BLOCK < size) continue;
        this.written.delete(index);
        this.own.delete(index);
      }
      const last = Math.floor(size / BLOCK);
      if (this.written.has(last)) this.ownBlock(last).fill(0, size - last * BLOCK);
    } else if (fill && size > before) {
      const filled = new Uint8Array(BLOCK).fill(fill);
      const first = Math.min(Math.ceil(before / BLOCK) * BLOCK, size);
      const last = Math.max(first, Math.floor(size / BLOCK) * BLOCK);
      this.write(before, filled.subarray(0, first - before));
      for (let at = first; at < last; at += BLOCK) this.place(at / BLOCK, filled);
      this.write(last, filled.subarray(0, size - last));
    }
    return this;
  }

  changedTo(other: FileBytes) {
    const file = this.copy().resize(other.length);
    for (const [at, before, after] of file.pairs(other)) {
      for (let start = 0; start < after.length; start += BLOCK) {
        const block = after.subarray(start, start + BLOCK);
        if (!sameBytes(before.subarray(start, start + BLOCK), block)) file.write(at + start, block);
      }
    }
    return file;
  }

  changes() {
    const { length } = this;
    let base = new FileBytes(this.source).resize(length);
    const all = [...this.written.keys()].sort((a, b) => a - b);
    const bytes = (index: number) => this.written.get(index)!.subarray(0, length - index * BLOCK);
    const differs = (index: number) => !sameBytes(base.slice(index * BLOCK, (index + 1) * BLOCK), bytes(index));
    if (this.kept < base.kept) {
      const first = Math.floor(this.kept / BLOCK);
      const after = all.filter((index) => index >= first);
      if (after.length < Math.ceil(length / BLOCK) - first || after.some(differs)) base = base.resize(this.kept).resize(length);
    }
    return { kept: base.kept, blocks: all.filter(differs).map((index): [number, Uint8Array] => [index, bytes(index)]) };
  }

  private *extents(other: FileBytes): Generator<[number, number]> {
    const size = Math.min(this.length, other.length);
    let rest = 0;
    if (this.source === other.source) {
      rest = this.kept === other.kept ? size : Math.floor(Math.min(size, this.kept, other.kept) / BLOCK) * BLOCK;
      const blocks = [...new Set([...this.written.keys(), ...other.written.keys()])]
        .filter((index) => index * BLOCK < rest && this.written.get(index) !== other.written.get(index)).sort((a, b) => a - b);
      for (const index of blocks) yield [index * BLOCK, Math.min((index + 1) * BLOCK, rest)];
    }
    if (rest < size) yield [rest, size];
  }

  *pairs(other: FileBytes): Generator<[number, Uint8Array, Uint8Array]> {
    let left = new Uint8Array(BLOCK);
    let right = new Uint8Array(BLOCK);
    for (const [start, end] of this.extents(other)) {
      for (let at = start; at < end; at += left.length) {
        if (end - at > BLOCK && left.length === BLOCK) {
          left = new Uint8Array(CHUNK);
          right = new Uint8Array(CHUNK);
        }
        const length = Math.min(left.length, end - at);
        this.read(at, left.subarray(0, length));
        other.read(at, right.subarray(0, length));
        yield [at, left.subarray(0, length), right.subarray(0, length)];
      }
    }
  }

  same(other: FileBytes) {
    if (this === other) return true;
    if (this.length !== other.length) return false;
    for (const [, a, b] of this.pairs(other)) if (!sameBytes(a, b)) return false;
    return true;
  }

  span(other: FileBytes): [number, number] | null {
    const resized = this.length !== other.length;
    let first = -1;
    let last = 0;
    for (const [at, a, b] of this.pairs(other)) {
      if (sameBytes(a, b)) continue;
      if (first < 0) first = at + a.findIndex((byte, i) => byte !== b[i]);
      if (resized) break;
      last = a.length;
      while (a[last - 1] === b[last - 1]) last--;
      last += at;
    }
    if (resized) return [first < 0 ? Math.min(this.length, other.length) : first, Math.max(this.length, other.length)];
    return first < 0 ? null : [first, last];
  }
}
