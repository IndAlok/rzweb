// writes container files by their specifications, for the formats that common tools cannot make.
import { createHash } from 'node:crypto';
import zlib from 'node:zlib';

export type Files = Record<string, Uint8Array>;

const joinAll = (parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts));
const join = (...parts: Uint8Array[]) => joinAll(parts);
const text = (value: string) => new Uint8Array(Buffer.from(value, 'latin1'));
const zeros = (size: number) => new Uint8Array(size);
const pad = (bytes: Uint8Array, step: number) => join(bytes, zeros(-bytes.length & step - 1));

// numbers one after another. a negative width stands for the higher byte first.
export function numbers(...pairs: [width: number, value: number][]) {
  return join(...pairs.map(([width, value]) => {
    const bytes = zeros(Math.abs(width));
    for (let i = 0; i < bytes.length; i++) bytes[width < 0 ? bytes.length - 1 - i : i] = Math.floor(value / 256 ** i) % 256;
    return bytes;
  }));
}

function matches(data: Uint8Array, from: number, to: number, window: number, least: number, most: number) {
  // the places where three bytes were seen last.
  const found: { literals: Uint8Array; distance: number; length: number }[] = [];
  const seen = new Map<number, number>();
  const key = (i: number) => data[i] | data[i + 1] << 8 | data[i + 2] << 16;
  for (let i = Math.max(0, from - window); i < from; i++) seen.set(key(i), i);
  let start = from;
  for (let i = from; i < to;) {
    const before = i + 3 <= to ? seen.get(key(i)) : undefined;
    seen.set(key(i), i);
    let length = 0;
    if (before !== undefined && i - before <= window) while (length < most && i + length < to && data[before + length] === data[i + length]) length++;
    if (length < least) {
      i++;
      continue;
    }
    found.push({ literals: data.subarray(start, i), distance: i - before!, length });
    for (let k = i + 1; k < i + length; k++) seen.set(key(k), k);
    start = i += length;
  }
  return { found, rest: data.subarray(start, to) };
}

// lz4.

export function lz4Block(data: Uint8Array, from = 0, to = data.length, window = 65535) {
  const parts: Uint8Array[] = [];
  const long = (length: number) => {
    const bytes: number[] = [];
    for (length -= 15; length >= 0; length -= 255) bytes.push(Math.min(length, 255));
    return Uint8Array.from(bytes);
  };
  // the last bytes have to be literals.
  const { found, rest } = matches(data, from, Math.max(from, to - 12), window, 4, 1 << 20);
  for (const { literals, distance, length } of found) {
    parts.push(Uint8Array.of(Math.min(literals.length, 15) << 4 | Math.min(length - 4, 15)), long(literals.length), literals, numbers([2, distance]), long(length - 4));
  }
  const last = join(rest, data.subarray(Math.max(from, to - 12), to));
  parts.push(Uint8Array.of(Math.min(last.length, 15) << 4), long(last.length), last);
  return joinAll(parts);
}

export function xxh32(data: Uint8Array) {
  const [a, b, c, d, e] = [0x9e3779b1, 0x85ebca77, 0xc2b2ae3d, 0x27d4eb2f, 0x165667b1];
  const turn = (value: number, by: number) => value << by | value >>> 32 - by;
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  let at = 0;
  let sum = e;
  if (data.length > 15) {
    const lanes = [a + b | 0, b | 0, 0, -a | 0];
    for (; at + 16 <= data.length; at += 16) for (let i = 0; i < 4; i++) lanes[i] = Math.imul(turn(lanes[i] + Math.imul(view.getUint32(at + i * 4, true), b) | 0, 13), a);
    sum = turn(lanes[0], 1) + turn(lanes[1], 7) + turn(lanes[2], 12) + turn(lanes[3], 18) | 0;
  }
  sum = sum + data.length | 0;
  for (; at + 4 <= data.length; at += 4) sum = Math.imul(turn(sum + Math.imul(view.getUint32(at, true), c) | 0, 17), d);
  for (; at < data.length; at++) sum = Math.imul(turn(sum + Math.imul(data[at], e) | 0, 11), a);
  sum = Math.imul(sum ^ sum >>> 15, b);
  sum = Math.imul(sum ^ sum >>> 13, c);
  return (sum ^ sum >>> 16) >>> 0;
}

export function lz4Frame(data: Uint8Array, { linked = true, sums = true, size = true, legacy = false } = {}) {
  const parts: Uint8Array[] = [];
  const most = legacy ? 1 << 23 : 1 << 16;
  if (legacy) parts.push(numbers([4, 0x184c2102]));
  else {
    const header = join(Uint8Array.of(0x40 | (linked ? 0 : 32) | (sums ? 20 : 0) | (size ? 8 : 0), 4 << 4), size ? numbers([8, data.length]) : zeros(0));
    parts.push(numbers([4, 0x184d2204]), header, Uint8Array.of(xxh32(header) >>> 8));
  }
  for (let at = 0; at < data.length; at += most) {
    const end = Math.min(at + most, data.length);
    const block = linked && !legacy ? lz4Block(data, at, end) : lz4Block(data.slice(at, end));
    const plain = !legacy && block.length >= end - at;
    const bytes = plain ? data.subarray(at, end) : block;
    parts.push(numbers([4, bytes.length + (plain ? 0x80000000 : 0)]), bytes);
    if (sums && !legacy) parts.push(numbers([4, xxh32(bytes.slice())]));
  }
  if (!legacy) parts.push(zeros(4), sums ? numbers([4, xxh32(data)]) : zeros(0));
  return join(...parts);
}

// what the program compress writes.

export function lzw(data: Uint8Array, longest = 16) {
  const out: number[] = [0x1f, 0x9d, 0x80 | longest];
  let known = new Map<string, number>();
  let next = 257;
  let bits = 9;
  let group: number[] = [];
  // eight codes of the same length make a group, and a shorter one is filled up.
  const flush = () => {
    if (!group.length) return;
    let hold = 0n;
    group.forEach((code, i) => { hold |= BigInt(code) << BigInt(i * bits); });
    for (let i = 0; i < bits; i++) out.push(Number(hold >> BigInt(i * 8) & 255n));
    group = [];
  };
  const put = (code: number) => {
    group.push(code);
    if (group.length === 8) flush();
  };
  let word = -1;
  data.forEach((byte, i) => {
    if (word < 0) {
      word = byte;
      return;
    }
    const key = word + ',' + byte;
    const code = known.get(key);
    if (code !== undefined) {
      word = code;
      return;
    }
    put(word);
    if (next < 1 << longest) {
      if (next > (1 << bits) - 1 && bits < longest) {
        flush();
        bits++;
      }
      known.set(key, next++);
    } else if (i % 100000 > 90000) {
      put(256);
      flush();
      known = new Map();
      next = 257;
      bits = 9;
    }
    word = byte;
  });
  if (word >= 0) put(word);
  if (group.length) {
    const size = Math.ceil(group.length * bits / 8);
    const before = out.length;
    flush();
    out.length = before + size;
  }
  return Uint8Array.from(out);
}

// cabinet.

const cabSum = (bytes: Uint8Array, sum: number) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const whole = bytes.length & ~3;
  for (let i = 0; i < whole; i += 4) sum ^= view.getUint32(i, true);
  return sum ^ bytes.subarray(whole).reduce((rest, byte) => rest << 8 | byte, 0);
};

export function cabinet(files: Files, kind: 'none' | 'mszip' | 'lzx', { window = 16, reserved = 0, continued = false } = {}) {
  const data = join(...Object.values(files));
  const blocks: Uint8Array[] = [];
  const lzx = kind === 'lzx' ? new LzxWriter(data, window) : undefined;
  for (let at = 0; at < data.length; at += 32768) {
    const plain = data.subarray(at, at + 32768);
    const packed = kind === 'none' ? plain : lzx ? lzx.frame(at, plain.length)
      : join(text('CK'), new Uint8Array(zlib.deflateRawSync(plain, at ? { dictionary: data.subarray(at - 32768, at) } : {})));
    const head = join(numbers([2, packed.length], [2, plain.length]), zeros(reserved));
    blocks.push(numbers([4, cabSum(head, cabSum(packed, 0)) >>> 0]), head, packed);
  }
  // the first part of a block. the rest of it and of its file are in the next cabinet.
  if (continued) {
    const packed = join(text('CK'), zeros(98));
    const head = join(numbers([2, packed.length], [2, 0]), zeros(reserved));
    blocks.push(numbers([4, cabSum(head, cabSum(packed, 0)) >>> 0]), head, packed);
  }
  let at = 0;
  const list = Object.entries({ ...files, ...continued && { 'goes on': zeros(4096) } }).map(([name, { length }]) => {
    const bytes = new Uint8Array(Buffer.from(name.replace(/\//g, '\\')));
    const entry = join(numbers([4, length], [4, at], [2, at < data.length || !continued ? 0 : 0xfffe], [2, 0x5a21], [2, 0x6000], [2, bytes.some((byte) => byte > 127) ? 0xa0 : 0x20]), bytes, zeros(1));
    at += length;
    return entry;
  });
  const names = join(...list);
  const extra = join(reserved ? join(numbers([2, 4], [1, 0], [1, reserved]), zeros(4)) : zeros(0), text(continued ? 'two.cab\0disk 2\0' : ''));
  const first = 36 + extra.length + 8;
  const body = join(...blocks);
  return join(text('MSCF'), numbers([4, 0], [4, first + names.length + body.length], [4, 0], [4, first], [4, 0], [1, 3], [1, 1], [2, 1], [2, list.length], [2, (reserved ? 4 : 0) + (continued ? 2 : 0)], [2, 7], [2, 0]),
    extra, numbers([4, first + names.length], [2, blocks.length / 3], [2, kind === 'none' ? 0 : kind === 'mszip' ? 1 : 3 | window << 8]), names, body);
}

// a small packer for lzx: one block of a changing kind for each frame, with codes of nearly the same length.
class LzxWriter {
  private readonly data: Uint8Array;
  private readonly window: number;
  private readonly lengths: Uint8Array;
  private readonly runs = new Uint8Array(249);
  private bits: number[] = [];
  private readonly recent = [1, 1, 1];

  constructor(data: Uint8Array, window: number) {
    this.data = data;
    this.window = window;
    this.lengths = new Uint8Array(256 + [30, 32, 34, 36, 38, 42, 50][window - 15] * 8);
    // targets of calls are counted from the beginning.
    const size = data.length;
    this.data = data.slice();
    const view = new DataView(this.data.buffer);
    for (let start = 0; start < size; start += 32768) {
      const end = Math.min(start + 32768, size);
      for (let i = start; i < end - 10; i++) {
        if (this.data[i] !== 0xe8) continue;
        const target = view.getInt32(i + 1, true);
        if (target >= -i && target < size) view.setInt32(i + 1, target < size - i ? target + i : target - size, true);
        i += 4;
      }
    }
  }

  private put(value: number, count: number) {
    for (let i = count - 1; i >= 0; i--) this.bits.push(Math.floor(value / 2 ** i) % 2);
  }

  // a whole code with lengths that differ by one at most.
  private static code(used: number[], count: number) {
    const lengths = new Uint8Array(count);
    const all = [...new Set(used)].sort((a, b) => a - b);
    for (let i = 0; all.length < 2; i++) if (!all.includes(i)) all.push(i);
    all.sort((a, b) => a - b);
    const bits = Math.ceil(Math.log2(all.length));
    const short = 2 ** bits - all.length;
    all.forEach((symbol, i) => { lengths[symbol] = i < short ? bits - 1 : bits; });
    const codes = new Map<number, [number, number]>();
    let value = 0;
    for (let length = 1; length <= bits; length++, value *= 2) for (const symbol of all) if (lengths[symbol] === length) codes.set(symbol, [value++, length]);
    return { lengths, codes };
  }

  private writeLengths(before: Uint8Array, now: Uint8Array, from: number, to: number) {
    const steps: number[][] = [];
    for (let i = from; i < to;) {
      let run = 1;
      while (i + run < to && now[i + run] === now[i]) run++;
      if (!now[i] && run > 19) {
        const count = Math.min(run, 51);
        steps.push([18, count - 20, 5]);
        i += count;
      } else if (!now[i] && run > 3) {
        const count = Math.min(run, 19);
        steps.push([17, count - 4, 4]);
        i += count;
      } else {
        const symbol = (before[i] - now[i] + 17) % 17;
        if (run > 3) {
          const count = Math.min(run, 5);
          steps.push([19, count - 4, 1, symbol]);
          i += count;
        } else {
          steps.push([symbol]);
          i++;
        }
      }
    }
    const { lengths, codes } = LzxWriter.code(steps.flatMap((step) => step.length > 3 ? [step[0], step[3]] : [step[0]]), 20);
    lengths.forEach((length) => this.put(length, 4));
    for (const [symbol, extra, width, second] of steps) {
      this.put(...codes.get(symbol)!);
      if (width) this.put(extra, width);
      if (second !== undefined) this.put(...codes.get(second)!);
    }
    before.set(now.subarray(from, to), from);
  }

  frame(from: number, size: number) {
    const { data, recent, window } = this;
    this.bits = [];
    if (!from) {
      this.put(1, 1);
      this.put(data.length, 32);
    }
    const kind = [1, 2, 3][from / 32768 % 3];
    this.put(kind, 3);
    this.put(size, 24);
    if (kind === 3) {
      this.put(0, 16 - this.bits.length % 16);
      return join(this.bytes(), numbers(...recent.map((value) => [4, value] as [number, number])), data.subarray(from, from + size), zeros(size & 1));
    }
    const steps: { symbol: number; long?: number; extra?: [number, number]; low?: number }[] = [];
    const { found, rest } = matches(data, from, from + size, 2 ** window - 3, 3, 257);
    for (const { literals, distance, length } of [...found, { literals: rest, distance: 0, length: 0 }]) {
      literals.forEach((symbol) => steps.push({ symbol }));
      if (!length) continue;
      let slot = recent.indexOf(distance);
      const step: typeof steps[0] = { symbol: 0 };
      if (slot >= 0) [recent[0], recent[slot]] = [recent[slot], recent[0]];
      else {
        const value = distance + 2;
        const bits = 31 - Math.clz32(value);
        slot = value < 4 ? value : bits > 18 ? 36 + (value >> 17) - 2 : bits * 2 + (value >> bits - 1 & 1);
        const extra = slot < 4 ? 0 : Math.min(17, (slot >> 1) - 1);
        const footer = value % 2 ** extra;
        if (kind === 2 && extra > 2) Object.assign(step, { extra: [footer >> 3, extra - 3], low: footer & 7 });
        else step.extra = [footer, extra];
        recent.unshift(distance);
        recent.pop();
      }
      step.symbol = 256 + slot * 8 + Math.min(length - 2, 7);
      if (length > 8) step.long = length - 9;
      steps.push(step);
    }
    const main = LzxWriter.code(steps.map(({ symbol }) => symbol), this.lengths.length);
    const long = LzxWriter.code(steps.flatMap(({ long = -1 }) => long < 0 ? [] : [long]), 249);
    if (kind === 2) for (let i = 0; i < 8; i++) this.put(3, 3);
    this.writeLengths(this.lengths, main.lengths, 0, 256);
    this.writeLengths(this.lengths, main.lengths, 256, this.lengths.length);
    this.writeLengths(this.runs, long.lengths, 0, 249);
    for (const { symbol, long: more, extra, low } of steps) {
      this.put(...main.codes.get(symbol)!);
      if (more !== undefined) this.put(...long.codes.get(more)!);
      if (extra) this.put(...extra);
      if (low !== undefined) this.put(low, 3);
    }
    this.put(0, -this.bits.length & 15);
    return this.bytes();
  }

  // sixteen bits at a time, the lower byte first.
  private bytes() {
    const bytes = zeros(this.bits.length / 8);
    this.bits.forEach((bit, i) => { bytes[i >> 3 ^ 1] |= bit << 7 - (i & 7); });
    return bytes;
  }
}

// rpm. files that share their bytes are one file with several names, and a name that ends with / is a folder.

export function rpm(files: Files, payload: Uint8Array, { bare = false } = {}) {
  const names = Object.keys(files).map((name) => name.replace(/\/$/, ''));
  const isFolder = Object.keys(files).map((name) => name.endsWith('/'));
  const data = Object.values(files);
  const entries: [tag: number, type: number, count: number, bytes: Uint8Array][] = [];
  const texts = (values: string[]) => join(...values.map((value) => join(new Uint8Array(Buffer.from(value)), zeros(1))));
  const folders = [...new Set(names.map((name) => '/' + name.replace(/[^/]*$/, '')))];
  entries.push([1000, 6, 1, texts(['sample'])]);
  entries.push([1028, 4, names.length, numbers(...data.map(({ length }): [number, number] => [-4, length]))]);
  entries.push([1030, 3, names.length, numbers(...isFolder.map((yes): [number, number] => [-2, yes ? 0x41ed : 0x81a4]))]);
  entries.push([1035, 8, names.length, texts(data.map((bytes, i) => isFolder[i] ? '' : createHash('sha256').update(bytes).digest('hex')))]);
  entries.push([1036, 8, names.length, texts(names.map(() => ''))]);
  entries.push([1095, 4, names.length, numbers(...names.map((): [number, number] => [-4, 1]))]);
  entries.push([1096, 4, names.length, numbers(...data.map((bytes): [number, number] => [-4, data.indexOf(bytes) + 1]))]);
  entries.push([1116, 4, names.length, numbers(...names.map((name): [number, number] => [-4, folders.indexOf('/' + name.replace(/[^/]*$/, ''))]))]);
  entries.push([1117, 8, names.length, texts(names.map((name) => name.replace(/^.*\//, '')))]);
  entries.push([1118, 8, folders.length, texts(folders)]);
  entries.push([5011, 4, 1, numbers([-4, 8])]);
  const header = (list: typeof entries) => {
    let store = zeros(0);
    const table = list.map(([tag, type, count, bytes]) => {
      if (type === 4 || type === 3) store = pad(store, 4);
      const place = store.length;
      store = join(store, bytes);
      return numbers([-4, tag], [-4, type], [-4, place], [-4, count]);
    });
    return join(numbers([-4, 0x8eade801], [4, 0], [-4, list.length], [-4, store.length]), ...table, store);
  };
  const lead = join(numbers([-4, 0xedabeedb], [1, 3], [1, 0], [-2, 0], [-2, 1]), pad(text('sample-1-1'), 66).slice(0, 66), numbers([-2, 1], [-2, 5]), zeros(16));
  const packed = bare ? join(...names.map((_, i) => pad(join(text('07070X' + i.toString(16).padStart(8, '0')), zeros(2), isFolder[i] || data.lastIndexOf(data[i]) !== i ? zeros(0) : data[i]), 4)), text('07070X') && cpioEnd()) : payload;
  const body = join(header(entries), new Uint8Array(zlib.gzipSync(packed)));
  return join(lead, pad(header([[1000, 4, 1, numbers([-4, body.length])]]), 8), body);
}

const cpioEnd = () => pad(text('070701' + '0'.repeat(88) + '0000000b' + '00000000' + 'TRAILER!!!\0'), 4);

// squashfs.

export function squashfs(files: Files, packer: 1 | 4 | 5 | 6 | 2, pack: (data: Uint8Array) => Uint8Array, { blockSize = 1 << 17, links = {} as Record<string, string>, empty = [] as string[] } = {}) {
  const parts: Uint8Array[] = [zeros(96)];
  let size = 96;
  const add = (bytes: Uint8Array) => {
    parts.push(bytes);
    size += bytes.length;
    return size - bytes.length;
  };
  const packed = (data: Uint8Array): [Uint8Array, boolean] => {
    const small = pack(data);
    return small.length < data.length ? [small, false] : [data, true];
  };
  // blocks of whole files first, the ends of all of them together.
  let ends = zeros(0);
  const tails: [number, number][] = [];
  const closeTail = () => {
    if (!ends.length) return;
    const [bytes, plain] = packed(ends);
    tails.push([add(bytes), bytes.length + (plain ? 1 << 24 : 0)]);
    ends = zeros(0);
  };
  const contents = new Map<string, { at: number; list: number[]; tail: number; offset: number; size: number }>();
  for (const [name, data] of Object.entries(files)) {
    const at = size;
    const list: number[] = [];
    const whole = Math.floor(data.length / blockSize) * blockSize;
    for (let i = 0; i < whole; i += blockSize) {
      const block = data.subarray(i, i + blockSize);
      if (block.every((byte) => !byte)) {
        list.push(0);
        continue;
      }
      const [bytes, plain] = packed(block);
      add(bytes);
      list.push(bytes.length + (plain ? 1 << 24 : 0));
    }
    const rest = data.subarray(whole);
    if (ends.length + rest.length > blockSize) closeTail();
    contents.set(name, { at, list, tail: rest.length ? tails.length : 0xffffffff, offset: ends.length, size: data.length });
    ends = join(ends, rest);
  }
  closeTail();
  // tables of 8 KiB each. a place in one is its block and the offset inside.
  const table = () => {
    let raw = zeros(0);
    const done: Uint8Array[] = [];
    let used = 0;
    const flush = () => {
      if (!raw.length) return;
      const [bytes, plain] = packed(raw.slice(0, 8192));
      done.push(numbers([2, bytes.length + (plain ? 0x8000 : 0)]), bytes);
      used += bytes.length + 2;
      raw = raw.slice(8192);
    };
    return {
      put(bytes: Uint8Array) {
        while (raw.length >= 8192) flush();
        const place: [number, number] = [used, raw.length];
        raw = join(raw, bytes);
        return place;
      },
      end() {
        while (raw.length) flush();
        return join(...done);
      },
    };
  };
  const inodes = table();
  const folders = table();
  let number = 0;
  type Place = { place: [number, number]; type: number; number: number };
  const folder = (path: string): Place => {
    const inside = new Set([...Object.keys(files), ...Object.keys(links), ...empty].filter((name) => name.startsWith(path) && name !== path).map((name) => name.slice(path.length).split('/')[0]));
    const made = [...inside].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))).map((name): [string, Place] => {
      const full = path + name;
      const id = () => ++number;
      const base = (type: number, id: number) => numbers([2, type], [2, 0o644], [2, 0], [2, 0], [4, 0], [4, id]);
      if (full in links) {
        const own = id();
        const target = text(links[full]);
        return [name, { place: inodes.put(join(base(3, own), numbers([4, 1], [4, target.length]), target)), type: 3, number: own }];
      }
      const file = contents.get(full);
      if (!file) return [name, folder(full + '/')];
      const own = id();
      const list = numbers(...file.list.map((value): [number, number] => [4, value]));
      const large = own % 2 === 0;
      return [name, {
        place: inodes.put(large
          ? join(base(9, own), numbers([8, file.at], [8, file.size], [8, 0], [4, 1], [4, file.tail], [4, file.offset], [4, 0xffffffff]), list)
          : join(base(2, own), numbers([4, file.at], [4, file.tail], [4, file.offset], [4, file.size]), list)),
        type: 2, number: own,
      }];
    });
    let listing = 3;
    let at: [number, number] | undefined;
    for (let i = 0; i < made.length;) {
      const [, { place: [block], number }] = made[i];
      const group: typeof made = [];
      while (i < made.length && made[i][1].place[0] === block && group.length < 256 && Math.abs(made[i][1].number - number) < 32768) group.push(made[i++]);
      const bytes = join(numbers([4, group.length - 1], [4, block], [4, number]), ...group.map(([name, entry]) => {
        const plain = new Uint8Array(Buffer.from(name));
        return join(numbers([2, entry.place[1]], [2, entry.number - number & 0xffff], [2, entry.type], [2, plain.length - 1]), plain);
      }));
      const place = folders.put(bytes);
      at ??= place;
      listing += bytes.length;
    }
    const own = ++number;
    // a folder without files points at the listing of the next one.
    const [block, offset] = at ?? folders.put(zeros(0));
    return { place: inodes.put(numbers([2, 1], [2, 0o755], [2, 0], [2, 0], [4, 0], [4, own], [4, block], [4, 2], [2, listing], [2, offset], [4, 0])), type: 1, number: own };
  };
  const root = folder('');
  const inodeTable = add(inodes.end());
  const folderTable = add(folders.end());
  const fragments = table();
  fragments.put(numbers(...tails.flatMap(([at, size]): [number, number][] => [[8, at], [4, size], [4, 0]])));
  const fragmentBlock = tails.length ? add(fragments.end()) : 0;
  const fragmentTable = tails.length ? add(numbers([8, fragmentBlock])) : 0xffffffff * 2 ** 32 + 0xffffffff;
  const ids = add(join(numbers([2, 0x8004]), zeros(4)));
  const idTable = add(numbers([8, ids]));
  const none = Uint8Array.from({ length: 8 }, () => 255);
  parts[0] = join(text('hsqs'), numbers([4, number], [4, 0], [4, blockSize], [4, tails.length], [2, packer], [2, Math.log2(blockSize)], [2, 0], [2, 1], [2, 4], [2, 0],
    [2, root.place[1]], [6, root.place[0]], [8, size], [8, idTable]), none, numbers([8, inodeTable], [8, folderTable]), tails.length ? numbers([8, fragmentTable]) : none, none);
  return pad(join(...parts), 4096);
}

// a disc image with plain names, the names of unix and the ones of windows.

export function disc(files: Files, { unix = true, joliet = true, links = {} as Record<string, string>, starter = undefined as Uint8Array | undefined, split = 0 } = {}) {
  const both = (width: number, value: number) => numbers([width, value], [-width, value]);
  const sectors = new Map<number, Uint8Array>();
  let next = 16 + 2 + (joliet ? 1 : 0) + (starter ? 1 : 0);
  const take = (bytes: Uint8Array) => {
    const at = next;
    sectors.set(at, bytes.length ? pad(bytes, 2048) : zeros(2048));
    next += Math.max(1, Math.ceil(bytes.length / 2048));
    return at;
  };
  // a long file can be split into parts that follow each other in its folder.
  const places = new Map(Object.entries(files).map(([name, data]) => {
    const step = split && data.length > split ? split : data.length || 1;
    const parts: [number, number][] = [];
    for (let at = 0; at < Math.max(data.length, 1); at += step) parts.push([take(data.subarray(at, at + step)), Math.min(step, data.length - at)]);
    return [name, parts];
  }));
  const record = (name: Uint8Array, at: number, size: number, flags: number, use = zeros(0)) => {
    const head = join(both(4, at), both(4, size), Uint8Array.of(126, 1, 1, 0, 0, 0, 0, flags, 0, 0), both(2, 1), Uint8Array.of(name.length), name, zeros(1 - name.length % 2), use);
    const bytes = join(Uint8Array.of(0, 0), head, zeros(head.length % 2));
    bytes[0] = bytes.length;
    return bytes;
  };
  const wide = (name: string) => Uint8Array.from(Buffer.from(name, 'utf16le')).map((_, i, all) => all[i ^ 1]);
  const field = (kind: string, data: Uint8Array) => join(text(kind), Uint8Array.of(data.length + 4, 1), data);
  const attributes = (mode: number) => field('PX', join(both(4, mode), both(4, 1), both(4, 0), both(4, 0)));
  const long: Uint8Array[] = [];
  const longAt = unix ? take(zeros(2048)) : 0;
  const nameFields = (name: string) => {
    const bytes = new Uint8Array(Buffer.from(name));
    if (bytes.length < 100) return field('NM', join(zeros(1), bytes));
    // the rest of a long name stands somewhere else.
    const rest = field('NM', join(zeros(1), bytes.subarray(60)));
    const offset = long.reduce((sum, { length }) => sum + length, 0);
    long.push(rest);
    return join(field('NM', join(Uint8Array.of(1), bytes.subarray(0, 60))), field('CE', join(both(4, longAt), both(4, offset), both(4, rest.length))));
  };
  let count = 0;
  const build = (windows: boolean, path = '', parent?: [number, number]): [number, number] => {
    const inside = [...new Set([...Object.keys(files), ...(windows ? [] : Object.keys(links))].filter((name) => name.startsWith(path)).map((name) => name.slice(path.length).split('/')[0]))];
    const isFolder = (name: string) => !(path + name in files) && !(path + name in links);
    const at = next;
    const make = (own: [number, number], children: Map<string, [number, number]>) => {
      const rows = [
        record(zeros(1), ...own, 2, windows || !unix ? undefined : join(parent ? zeros(0) : field('SP', Uint8Array.of(0xbe, 0xef, 0)), attributes(0o40755))),
        record(Uint8Array.of(1), ...parent ?? own, 2),
      ];
      for (const name of inside) {
        // windows allows 64 letters.
        const plain = windows ? wide(name.slice(0, 64)) : text('F' + String(++count).padStart(6, '0') + (isFolder(name) ? '' : '.BIN;1'));
        const more = (mode: number, ...fields: Uint8Array[]) => windows || !unix ? undefined : join(attributes(mode), nameFields(name), ...fields);
        const full = path + name;
        if (full in links) {
          const target = links[full].split('/').map((part) => part === '..' ? Uint8Array.of(4, 0) : join(Uint8Array.of(0, part.length), text(part)));
          rows.push(record(plain, 0, 0, 0, more(0o120777, field('SL', join(zeros(1), ...target)))));
        } else if (isFolder(name)) rows.push(record(plain, ...children.get(name) ?? [0, 0], 2, more(0o40755)));
        else places.get(full)!.forEach(([at, size], i, all) => rows.push(record(plain, at, size, i < all.length - 1 ? 128 : 0, more(0o100644))));
      }
      // a record never crosses the end of a sector.
      let bytes = zeros(0);
      for (const row of rows) {
        if (bytes.length % 2048 + row.length > 2048) bytes = pad(bytes, 2048);
        bytes = join(bytes, row);
      }
      return pad(bytes, 2048);
    };
    // the first time only to know how long it gets.
    const before = [count, long.length];
    const size = make([at, 0], new Map()).length;
    [count, long.length] = before;
    take(zeros(size));
    const own: [number, number] = [at, size];
    const children = new Map(inside.filter(isFolder).map((name) => [name, build(windows, path + name + '/', own)]));
    sectors.set(at, make(own, children));
    return own;
  };
  const root = build(false);
  const second = joliet ? build(true) : root;
  if (unix) sectors.set(longAt, pad(join(...long, zeros(1)), 2048));
  const tables = [take(join(numbers([1, 1], [1, 0], [4, root[0]], [2, 1]), zeros(2))), take(join(numbers([1, 1], [1, 0], [-4, root[0]], [-2, 1]), zeros(2)))];
  const boot = starter && take(starter);
  const catalog = starter && take(join(Uint8Array.of(1, 0, 0, 0), zeros(24), Uint8Array.of(0xaa, 0x55, 0x55, 0xaa), Uint8Array.of(0x88, 0, 0, 0, 0, 0), numbers([2, Math.ceil(starter.length / 512)], [4, boot!]), zeros(20)));
  const describe = (type: number, [at, size]: [number, number], escape = zeros(32)) => {
    const name = pad(text('SAMPLE'.padEnd(32)), 32);
    const bytes = join(Uint8Array.of(type), text('CD001'), Uint8Array.of(1, 0), text(' '.repeat(32)), name, zeros(8), both(4, next), escape, both(2, 1), both(2, 1), both(2, 2048),
      both(4, 10), numbers([4, tables[0]], [4, 0], [-4, tables[1]], [-4, 0]), record(zeros(1), at, size, 2), text(' '.repeat(623)), text('0'.repeat(16) + '\0'), text('0'.repeat(16) + '\0'),
      text('0'.repeat(16) + '\0'), text('0'.repeat(16) + '\0'), Uint8Array.of(1));
    return pad(bytes, 2048);
  };
  const heads = [describe(1, root)];
  if (starter) heads.push(pad(join(Uint8Array.of(0), text('CD001'), Uint8Array.of(1), pad(text('EL TORITO SPECIFICATION'), 64), numbers([4, catalog!])), 2048));
  if (joliet) heads.push(describe(2, second, pad(text('%/E'), 32)));
  heads.push(pad(join(Uint8Array.of(255), text('CD001'), Uint8Array.of(1)), 2048));
  return join(zeros(32768), ...heads, ...sectors.values());
}

// a program of one part that fills all of its bytes.
export function elf(size: number) {
  const head = numbers([-4, 0x7f454c46], [1, 2], [1, 1], [1, 1], [1, 0], [8, 0], [2, 2], [2, 62], [4, 1], [8, 0x401000], [8, 64], [8, 0], [4, 0], [2, 64], [2, 56], [2, 1], [2, 64], [2, 0], [2, 0],
    [4, 1], [4, 5], [8, 0], [8, 0x400000], [8, 0x400000], [8, size], [8, size], [8, 4096]);
  return join(head, zeros(size - head.length));
}

// what u-boot starts. type 4 holds several files.
export function uimage(data: Uint8Array | Uint8Array[], { packer = 0, base = 0x80008000, entry = 0x80008040 } = {}) {
  const several = Array.isArray(data);
  const body = several ? join(...data.map(({ length }) => numbers([-4, length])), zeros(4), ...data.map((part) => pad(part, 4))) : data;
  const head = (sum: number) => join(numbers([-4, 0x27051956], [-4, sum], [-4, 0], [-4, body.length], [-4, base], [-4, entry], [-4, zlib.crc32(body)], [1, 5], [1, 2], [1, several ? 4 : 2], [1, packer]),
    text('Linux-6.1'.padEnd(32, '\0')));
  return join(head(zlib.crc32(head(0))), body);
}

// what a phone starts, in its five versions.
export function androidBoot(version: number, { kernel, ramdisk, second = zeros(0), dtb = zeros(0) }: Record<'kernel' | 'ramdisk', Uint8Array> & { second?: Uint8Array; dtb?: Uint8Array }, page = 2048) {
  if (version > 2) {
    const size = version === 3 ? 1580 : 1584;
    const head = join(text('ANDROID!'), numbers([4, kernel.length], [4, ramdisk.length], [4, 0], [4, size]), zeros(16), numbers([4, version]), zeros(1536), version > 3 ? numbers([4, 0]) : zeros(0));
    return join(...[head, kernel, ramdisk].map((part) => pad(part, 4096)));
  }
  const head = join(text('ANDROID!'), numbers([4, kernel.length], [4, 0x10008000], [4, ramdisk.length], [4, 0x11000000], [4, second.length], [4, 0x10f00000], [4, 0x10000100], [4, page], [4, version], [4, 0]),
    zeros(16 + 512 + 32 + 1024), numbers([4, 0], [8, 0], [4, 1660], [4, version > 1 ? dtb.length : 0], [8, 0x11f00000]));
  return join(...[head, kernel, ramdisk, second, ...(version > 1 ? [dtb] : [])].map((part) => pad(part, page)));
}

export function vendorBoot({ ramdisk, dtb }: { ramdisk: Uint8Array; dtb: Uint8Array }) {
  const head = join(text('VNDRBOOT'), numbers([4, 3], [4, 4096], [4, 0x10008000], [4, 0x11000000], [4, ramdisk.length]), zeros(2048), numbers([4, 0x10000100]), zeros(16),
    numbers([4, 2112], [4, dtb.length], [8, 0x11f00000]), zeros(20));
  return join(...[head, ramdisk, dtb].map((part) => pad(part, 4096)));
}

// a disk image where blocks of one repeated word take next to nothing.
export function sparseImage(data: Uint8Array, block = 4096) {
  const chunks: Uint8Array[] = [];
  const image = pad(data, block);
  let raw: Uint8Array[] = [];
  const head = (kind: number, count: number, body: Uint8Array) => join(numbers([2, kind], [2, 0], [4, count], [4, 12 + body.length]), body);
  const flush = () => {
    if (raw.length) chunks.push(head(0xcac1, raw.length, joinAll(raw)));
    raw = [];
  };
  for (let at = 0; at < image.length; at += block) {
    const part = image.subarray(at, at + block);
    if (part.every((byte, i) => byte === part[i & 3])) {
      flush();
      chunks.push(part[0] || part[1] || part[2] || part[3] ? head(0xcac2, 1, part.slice(0, 4)) : head(0xcac3, 1, zeros(0)));
    } else raw.push(part);
  }
  flush();
  chunks.push(head(0xcac4, 0, zeros(4)));
  return join(numbers([4, 0xed26ff3a], [2, 1], [2, 0], [2, 28], [2, 12], [4, block], [4, image.length / block], [4, chunks.length], [4, 0]), ...chunks);
}

export type Loads = { address: number; data: Uint8Array }[];

export function uf2(parts: Loads, family = 0xe48bff56, step = 256) {
  const blocks = parts.flatMap(({ address, data }) => Array.from({ length: Math.ceil(data.length / step) }, (_, i) => ({ address: address + i * step, data: data.subarray(i * step, (i + 1) * step) })));
  return joinAll(blocks.map(({ address, data }, i) => join(numbers([4, 0x0a324655], [4, 0x9e5d5157], [4, 0x2000], [4, address], [4, data.length], [4, i], [4, blocks.length], [4, family]),
    data, zeros(476 - data.length), numbers([4, 0x0ab16f30]))));
}

const dfuEnd = (body: Uint8Array, version: number) => {
  const all = join(body, numbers([2, 0x2200], [2, 0xdf11], [2, 0x0483], [2, version]), text('UFD'), Uint8Array.of(16));
  return join(all, numbers([4, ~zlib.crc32(all) >>> 0]));
};
export const dfu = (data: Uint8Array) => dfuEnd(data, 0x100);

export function dfuse(targets: { name: string; parts: Loads }[]) {
  const body = targets.map(({ name, parts }, i) => {
    const elements = join(...parts.map(({ address, data }) => join(numbers([4, address], [4, data.length]), data)));
    return join(text('Target'), numbers([1, i], [4, 1]), text(name.padEnd(255, '\0')), numbers([4, elements.length], [4, parts.length]), elements);
  });
  const size = body.reduce((sum, { length }) => sum + length, 11);
  return dfuEnd(join(text('DfuSe'), numbers([1, 1], [4, size], [1, targets.length]), ...body), 0x11a);
}
