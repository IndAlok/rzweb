import { sameBytes, type ByteSource } from '../fileBytes.js';
import { bytesOf, check, damaged, Input, lastBytes, Output, type Chunks } from './bytes.js';
import { Xxh64 } from './checksums.js';

const broken = 'Its zstd data is damaged.';
const MAGIC = 0xfd2fb528;
const BLOCK = 1 << 17;

const word = (data: Uint8Array, i: number) => data[i] | data[i + 1] << 8 | data[i + 2] << 16 | data[i + 3] << 24;

// a stream that was written from its end to its beginning. a single one bit stands behind the last number.
class Backward {
  private left = 0;
  private start = 0;

  constructor(private readonly data: Uint8Array, from: number, to: number) {
    check(to > from && data[to - 1], broken);
    this.start = from * 8;
    this.left = to * 8 - 1 - (Math.clz32(data[to - 1]) - 24);
  }

  // up to 25 bits.
  read(count: number) {
    const at = this.left - count;
    check(at >= this.start, broken);
    this.left = at;
    return word(this.data, at >> 3) >>> (at & 7) & (1 << count) - 1;
  }

  has(count: number) {
    return this.left - count >= this.start;
  }

  get done() {
    return this.left === this.start;
  }
}

// a state machine that gives a symbol for each state, and says how to reach the next one.
interface States {
  log: number;
  symbols: Uint8Array;
  bits: Uint8Array;
  bases: Uint16Array;
}

function buildStates(counts: ArrayLike<number>, log: number): States {
  const size = 1 << log;
  const symbols = new Uint8Array(size);
  const bits = new Uint8Array(size);
  const bases = new Uint16Array(size);
  const next = new Uint16Array(counts.length);
  let high = size - 1;
  for (let symbol = 0; symbol < counts.length; symbol++) {
    next[symbol] = Math.abs(counts[symbol]);
    if (counts[symbol] < 0) symbols[high--] = symbol;
  }
  let at = 0;
  for (let symbol = 0; symbol < counts.length; symbol++) {
    for (let i = 0; i < counts[symbol]; i++) {
      symbols[at] = symbol;
      do at = at + (size >> 1) + (size >> 3) + 3 & size - 1; while (at > high);
    }
  }
  check(!at, broken);
  for (let i = 0; i < size; i++) {
    const state = next[symbols[i]]++;
    bits[i] = log - 31 + Math.clz32(state);
    bases[i] = (state << bits[i]) - size;
  }
  return { log, symbols, bits, bases };
}

// how often each symbol occurs, and where the description of that ends.
function readStates(data: Uint8Array, from: number, end: number, longest: number, symbols: number): [States, number] {
  let bit = from * 8;
  const peek = (count: number) => word(data, bit >> 3) >>> (bit & 7) & (1 << count) - 1;
  const log = peek(4) + 5;
  bit += 4;
  check(log <= longest, broken);
  const counts: number[] = [];
  let left = (1 << log) + 1;
  let size = log + 1;
  while (left > 1) {
    check(counts.length < symbols && bit < end * 8, broken);
    const half = 1 << size - 1;
    const spare = 2 * half - 1 - left;
    let count = peek(size - 1);
    if (count < spare) bit += size - 1;
    else {
      count = peek(size);
      if (count >= half) count -= spare;
      bit += size;
    }
    count--;
    left -= Math.abs(count);
    counts.push(count);
    if (!count) {
      for (let more = 3; more === 3;) {
        more = peek(2);
        bit += 2;
        for (let i = 0; i < more; i++) counts.push(0);
        check(counts.length < symbols && bit < end * 8, broken);
      }
    }
    while (left < 1 << size - 1) size--;
  }
  check(left === 1 && counts.length <= symbols, broken);
  const at = bit + 7 >> 3;
  check(at <= end, broken);
  return [buildStates(counts, log), at];
}

// symbol << 4 | length for each value of the next bits.
interface Huffman {
  log: number;
  table: Uint16Array;
}

function buildHuffman(weights: number[]): Huffman {
  let sum = 0;
  for (const weight of weights) if (weight) sum += 1 << weight - 1;
  check(sum, broken);
  const log = 32 - Math.clz32(sum);
  const rest = (1 << log) - sum;
  check(log < 12 && !(rest & rest - 1), broken);
  // the last one is what is missing to a whole.
  weights.push(32 - Math.clz32(rest));
  const table = new Uint16Array(1 << log);
  let at = 0;
  for (let weight = 1; weight <= log; weight++) {
    weights.forEach((value, symbol) => {
      if (value === weight) table.fill(symbol << 4 | log + 1 - weight, at, at += 1 << weight - 1);
    });
  }
  return { log, table };
}

function readHuffman(data: Uint8Array, at: number, end: number): [Huffman, number] {
  const head = data[at++];
  const weights: number[] = [];
  if (head > 127) {
    const count = head - 127;
    const next = at + (count + 1 >> 1);
    check(next <= end, broken);
    for (let i = 0; i < count; i++) weights.push(i & 1 ? data[at + (i >> 1)] & 15 : data[at + (i >> 1)] >> 4);
    return [buildHuffman(weights), next];
  }
  const next = at + head;
  check(head && next <= end, broken);
  const [states, from] = readStates(data, at, next, 6, 256);
  const bits = new Backward(data, from, next);
  // two machines take turns until the bits run out.
  const state = [bits.read(states.log), bits.read(states.log)];
  for (let turn = 0; ; turn ^= 1) {
    check(weights.length < 255, broken);
    weights.push(states.symbols[state[turn]]);
    const count = states.bits[state[turn]];
    if (!bits.has(count)) {
      weights.push(states.symbols[state[turn ^ 1]]);
      break;
    }
    state[turn] = states.bases[state[turn]] + bits.read(count);
  }
  return [buildHuffman(weights), next];
}

function readText(data: Uint8Array, from: number, to: number, { log, table }: Huffman, out: Uint8Array, at: number, end: number) {
  check(to > from && data[to - 1], broken);
  const start = from * 8;
  const mask = (1 << log) - 1;
  let left = to * 8 - 1 - (Math.clz32(data[to - 1]) - 24);
  // 25 bits hold two symbols in any case.
  while (at < end - 1 && left > start + 32) {
    const place = left - 25;
    const bits = word(data, place >> 3) >>> (place & 7);
    const first = table[bits >> 25 - log & mask];
    const second = table[bits >> 25 - log - (first & 15) & mask];
    out[at++] = first >> 4;
    out[at++] = second >> 4;
    left -= (first & 15) + (second & 15);
  }
  while (at < end) {
    const place = left - log;
    const entry = table[(place < start ? word(data, from) << start - place : word(data, place >> 3) >>> (place & 7)) & mask];
    out[at++] = entry >> 4;
    left -= entry & 15;
  }
  check(left === start, broken);
}

// a base and a number of further bits for each code.
function ranges(plain: number, first: number, extra: number[]) {
  const bits = Uint8Array.from([...new Array<number>(plain).fill(0), ...extra]);
  const bases = new Uint32Array(bits.length);
  for (let i = 0, base = first; i < bits.length; i++) {
    bases[i] = base;
    base += 1 << bits[i];
  }
  return { bases, bits };
}
const literalLengths = ranges(16, 0, [1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
const matchLengths = ranges(32, 3, [1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);

// literal lengths, distances and match lengths: the longest table, the number of codes and the usual counts.
const ones = (count: number, value = 1) => new Array<number>(count).fill(value);
const kinds = [
  { longest: 9, codes: 36, usual: buildStates([4, 3, ...ones(11, 2), 1, 1, 1, ...ones(9, 2), 3, 2, ...ones(5), ...ones(4, -1)], 6) },
  { longest: 8, codes: 32, usual: buildStates([...ones(6), 2, 2, 2, ...ones(15), ...ones(5, -1)], 5) },
  { longest: 9, codes: 53, usual: buildStates([1, 4, 3, ...ones(6, 2), ...ones(37), ...ones(7, -1)], 6) },
];

class Frame {
  private huffman: Huffman | undefined;
  private readonly states: (States | undefined)[] = [];
  private readonly recent = [1, 4, 8];
  // a few zeros behind the end can be read, but are never used.
  private readonly data = new Uint8Array(BLOCK + 8);
  private readonly text = new Uint8Array(BLOCK);

  constructor(private readonly out: Output) {}

  // the unmatched bytes of a block. gives their number, the bytes and where the rest begins.
  private readLiterals(end: number): [Uint8Array, number] {
    const { data, text } = this;
    const head = data[0];
    const kind = head & 3;
    const format = head >> 2 & 3;
    if (kind < 2) {
      const from = format === 1 ? 2 : format === 3 ? 3 : 1;
      const size = from === 1 ? head >> 3 : from === 2 ? head >> 4 | data[1] << 4 : head >> 4 | data[1] << 4 | data[2] << 12;
      const next = from + (kind ? 1 : size);
      check(size <= BLOCK && next <= end, broken);
      return [kind ? text.fill(data[from], 0, size).subarray(0, size) : data.subarray(from, next), next];
    }
    const from = Math.max(3, format + 2);
    const width = from === 3 ? 10 : from === 4 ? 14 : 18;
    // up to 40 bits, so not with shifts.
    const all = head + data[1] * 2 ** 8 + data[2] * 2 ** 16 + (from > 3 ? data[3] * 2 ** 24 : 0) + (from > 4 ? data[4] * 2 ** 32 : 0);
    const size = Math.floor(all / 16) % 2 ** width;
    const next = from + Math.floor(all / 2 ** (4 + width));
    check(size <= BLOCK && next <= end, broken);
    let at = from;
    if (kind === 2) [this.huffman, at] = readHuffman(data, at, next);
    const { huffman } = this;
    check(huffman, broken);
    if (!format) readText(data, at, next, huffman, text, 0, size);
    else {
      const part = size + 3 >> 2;
      check(at + 6 <= next && part * 3 <= size, broken);
      let start = at + 6;
      for (let i = 0; i < 4; i++) {
        const stop = i < 3 ? start + (data[at + i * 2] | data[at + i * 2 + 1] << 8) : next;
        check(stop <= next, broken);
        readText(data, start, stop, huffman, text, part * i, i < 3 ? part * (i + 1) : size);
        start = stop;
      }
    }
    return [text.subarray(0, size), next];
  }

  private readMachines(at: number, end: number): number {
    const { data } = this;
    const modes = data[at++];
    check(!(modes & 3), broken);
    kinds.forEach(({ longest, codes, usual }, i) => {
      const mode = modes >> 6 - i * 2 & 3;
      if (!mode) this.states[i] = usual;
      else if (mode === 1) {
        check(at < end && data[at] < codes, broken);
        this.states[i] = { log: 0, symbols: data.slice(at, ++at), bits: new Uint8Array(1), bases: new Uint16Array(1) };
      } else if (mode === 2) [this.states[i], at] = readStates(data, at, end, longest, codes);
      check(this.states[i], broken);
    });
    return at;
  }

  block(input: Input, size: number) {
    const { data, out, recent } = this;
    data.set(input.take(size));
    data.fill(0, size, size + 8);
    const [text, start] = this.readLiterals(size);
    let at = start;
    check(at < size, broken);
    let count = data[at++];
    if (count > 127) count = count < 255 ? (count - 128 << 8) + data[at++] : data[at++] + (data[at++] << 8) + 0x7f00;
    if (!count) {
      out.append(text);
      return;
    }
    at = this.readMachines(at, size);
    const [lengths, places, matches] = this.states as States[];
    const bits = new Backward(data, at, size);
    let a = bits.read(lengths.log);
    let b = bits.read(places.log);
    let c = bits.read(matches.log);
    let used = 0;
    let written = text.length;
    for (let left = count; left; left--) {
      const place = places.symbols[b];
      const value = place > 16 ? (1 << place - 16 | bits.read(place - 16)) * 65536 + bits.read(16) : 1 << place | bits.read(place);
      const matchCode = matches.symbols[c];
      const match = matchLengths.bases[matchCode] + bits.read(matchLengths.bits[matchCode]);
      const literalCode = lengths.symbols[a];
      const literals = literalLengths.bases[literalCode] + bits.read(literalLengths.bits[literalCode]);
      if (left > 1) {
        a = lengths.bases[a] + bits.read(lengths.bits[a]);
        c = matches.bases[c] + bits.read(matches.bits[c]);
        b = places.bases[b] + bits.read(places.bits[b]);
      }
      let distance: number;
      if (value > 3) {
        distance = value - 3;
        recent[2] = recent[1];
        recent[1] = recent[0];
        recent[0] = distance;
      } else {
        // the last three distances have short names. without literals they move by one.
        const name = value - (literals ? 1 : 0);
        distance = name < 3 ? recent[name] : recent[0] - 1;
        if (name) {
          if (name > 1) recent[2] = recent[1];
          recent[1] = recent[0];
          recent[0] = distance;
        }
      }
      written += match;
      check(used + literals <= text.length && written <= BLOCK, broken);
      out.append(text.subarray(used, used += literals));
      out.copy(distance, match);
    }
    check(bits.done, broken);
    out.append(text.subarray(used));
  }
}

function readHeader(input: Input) {
  const flags = input.byte();
  check(!(flags & 8), broken);
  const single = flags & 32;
  let window = 0;
  if (!single) {
    const byte = input.byte();
    window = 2 ** (10 + (byte >> 3)) / 8 * (8 + (byte & 7));
  }
  const number = (bytes: number) => Array.from({ length: bytes }, (_, i) => input.byte() * 256 ** i).reduce((a, b) => a + b, 0);
  if (number([0, 1, 2, 4][flags & 3])) throw damaged('It was packed with a dictionary that is not in the file.');
  const width = [single ? 1 : 0, 2, 4, 8][flags >> 6];
  const size = width ? number(width) + (width === 2 ? 256 : 0) : undefined;
  return { size, window: single ? size! : window, summed: !!(flags & 4) };
}

const skippable = (magic: number) => magic >>> 4 === 0x184d2a5;

export function* unzstd(input: Input): Chunks {
  do {
    const magic = input.u32();
    if (skippable(magic)) {
      const size = input.u32();
      input.position += size;
      continue;
    }
    check(magic === MAGIC, broken);
    const { size, window, summed } = readHeader(input);
    const out = new Output(Math.max(window, 1024), size);
    const frame = new Frame(out);
    const sum = summed ? new Xxh64() : undefined;
    for (let last = 0; !last;) {
      const head = input.u16() | input.byte() << 16;
      last = head & 1;
      const kind = head >> 1 & 3;
      const length = head >> 3;
      check(kind < 3 && length <= BLOCK, broken);
      if (!kind) out.append(input.take(length));
      else if (kind === 2) frame.block(input, length);
      else {
        const byte = input.byte();
        if (length) {
          out.put(byte);
          out.copy(1, length - 1);
        }
      }
      if (!last && !out.full) continue;
      for (const chunk of out.take()) {
        sum?.update(chunk);
        yield chunk;
      }
    }
    check(size === undefined || size === out.total, broken);
    if (sum) check(sameBytes(sum.digest().subarray(0, 4), input.take(4)), 'A checksum is wrong. The file is damaged.');
    input.complete = input.position;
  } while (!input.done);
}

// what comes out, by the headers of all parts. undefined when only unpacking can tell.
export function zstdSize(source: ByteSource): number | undefined {
  if (!lastBytes(source, 4)) return undefined;
  try {
    let total = 0;
    for (let at = 0; at < source.size;) {
      const input = new Input(source, at);
      const magic = input.u32();
      if (skippable(magic)) {
        at = input.position + input.u32() + 4;
        continue;
      }
      const { size, summed } = readHeader(input);
      if (magic !== MAGIC || size === undefined) return undefined;
      total += size;
      at = input.position;
      for (let last = 0; !last;) {
        const [a, b, c] = bytesOf(source, at, 3);
        last = a & 1;
        at += 3 + ((a >> 1 & 3) === 1 ? 1 : (a | b << 8 | c << 16) >> 3);
      }
      if (summed) at += 4;
    }
    return total;
  } catch {
    return undefined;
  }
}
