import { adler32 } from './checksums.js';
import { check, cutOff, damaged, Output, type Chunks, type Input } from './bytes.js';

const broken = 'Its deflated data is damaged.';
const FAST = 11;
const MASK = (1 << FAST) - 1;

// a prefix code whose first bit is the lowest one.
class Codes {
  // symbol << 4 | length for the next eleven bits. 0 stands for a longer code.
  readonly table = new Uint16Array(1 << FAST);
  private readonly counts = new Uint16Array(16);
  private readonly symbols: Uint16Array;

  constructor(lengths: Uint8Array) {
    const { table, counts } = this;
    for (const length of lengths) counts[length]++;
    counts[0] = 0;
    const places = new Uint16Array(17);
    const next = new Uint16Array(17);
    for (let length = 1, left = 1; length < 16; length++) {
      left = left * 2 - counts[length];
      check(left >= 0, broken);
      places[length + 1] = places[length] + counts[length];
      next[length + 1] = next[length] + counts[length] << 1;
    }
    this.symbols = new Uint16Array(places[16]);
    lengths.forEach((length, symbol) => {
      if (!length) return;
      this.symbols[places[length]++] = symbol;
      const code = next[length]++;
      if (length > FAST) return;
      let turned = 0;
      for (let bit = 0; bit < length; bit++) turned |= (code >> bit & 1) << length - 1 - bit;
      for (; turned < 1 << FAST; turned += 1 << length) table[turned] = symbol << 4 | length;
    });
  }

  // the same for a longer code, bit by bit.
  long(bits: number) {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let length = 1; length < 16; length++) {
      code |= bits & 1;
      bits >>= 1;
      const count = this.counts[length];
      if (code - count < first) return this.symbols[index + code - first] << 4 | length;
      index += count;
      first = first + count << 1;
      code <<= 1;
    }
    throw damaged(broken);
  }
}

class Bits {
  hold = 0;
  held = 0;
  // zeros that were added behind the end of the file.
  private beyond = 0;

  constructor(readonly input: Input) {}

  // makes sure of fifteen bits.
  private fill() {
    const { input } = this;
    while (this.held < 15) {
      if (input.at === input.end && !input.refill()) check(++this.beyond < 5, cutOff);
      else this.hold |= input.bytes[input.at++] << this.held;
      this.held += 8;
    }
  }

  take(count: number) {
    if (this.held < 15) this.fill();
    const value = this.hold & (1 << count) - 1;
    this.hold >>= count;
    this.held -= count;
    return value;
  }

  symbol(codes: Codes) {
    if (this.held < 15) this.fill();
    const entry = codes.table[this.hold & MASK] || codes.long(this.hold);
    this.hold >>= entry & 15;
    this.held -= entry & 15;
    return entry >> 4;
  }

  // the rest of the last byte is unused.
  align() {
    const unused = (this.held >> 3) - this.beyond;
    check(unused >= 0, cutOff);
    this.input.back(unused);
    this.hold = this.held = this.beyond = 0;
  }
}

// how long a match is and how far back it begins: a base and a number of further bits for each code.
function ranges(count: number, first: number, group: number) {
  const bases = new Uint16Array(count);
  const extra = new Uint8Array(count);
  for (let i = 0, base = first; i < count; i++) {
    bases[i] = base;
    extra[i] = Math.max(0, Math.floor(i / group) - 1);
    base += 1 << extra[i];
  }
  return { bases, extra };
}
const distances = ranges(32, 1, 2);
const lengths = ranges(29, 3, 4);
const wideLengths = ranges(29, 3, 4);
lengths.bases[28] = 258;
lengths.extra[28] = 0;
wideLengths.bases[28] = 3;
wideLengths.extra[28] = 16;

// the greater part of a block, as long as neither the input nor the output comes near the end of its memory.
function decodeFast(bits: Bits, out: Output, symbols: Codes, places: Codes) {
  const { input } = bits;
  const { bytes: data, end } = input;
  const { bytes, history } = out;
  let { hold, held } = bits;
  let { at } = out;
  let from = input.at;
  const stop = Math.min(at + out.room, bytes.length - 258);
  while (from <= end - 8 && at < stop) {
    if (held < 15) {
      hold |= (data[from++] | data[from++] << 8) << held;
      held += 16;
    }
    const entry = symbols.table[hold & MASK] || symbols.long(hold);
    if (entry >> 4 === 256) break;
    hold >>= entry & 15;
    held -= entry & 15;
    if (entry < 4096) {
      bytes[at++] = entry >> 4;
      continue;
    }
    const code = (entry >> 4) - 257;
    check(code < 29, broken);
    if (held < 15) {
      hold |= (data[from++] | data[from++] << 8) << held;
      held += 16;
    }
    const length = lengths.bases[code] + (hold & (1 << lengths.extra[code]) - 1);
    hold >>= lengths.extra[code];
    held -= lengths.extra[code];
    if (held < 15) {
      hold |= (data[from++] | data[from++] << 8) << held;
      held += 16;
    }
    const place = places.table[hold & MASK] || places.long(hold);
    hold >>= place & 15;
    held -= place & 15;
    if (held < 15) {
      hold |= (data[from++] | data[from++] << 8) << held;
      held += 16;
    }
    const extra = distances.extra[place >> 4];
    const distance = distances.bases[place >> 4] + (hold & (1 << extra) - 1);
    hold >>= extra;
    held -= extra;
    if (length > 40 || distance > at || distance > history) {
      out.at = at;
      out.copy(distance, length);
      at = out.at;
    } else for (const last = at + length; at < last; at++) bytes[at] = bytes[at - distance];
  }
  bits.hold = hold;
  bits.held = held;
  input.at = from;
  out.at = at;
}

// false when there is enough to hand on, true at the end of the block.
function decode(bits: Bits, out: Output, symbols: Codes, places: Codes, { bases, extra }: typeof lengths) {
  while (!out.full) {
    if (extra === lengths.extra) decodeFast(bits, out, symbols, places);
    const symbol = bits.symbol(symbols);
    if (symbol < 256) {
      out.put(symbol);
      continue;
    }
    if (symbol === 256) return true;
    const code = symbol - 257;
    check(code < 29, broken);
    let length = bases[code];
    if (extra[code] === 16) length += bits.take(8) | bits.take(8) << 8;
    else if (extra[code]) length += bits.take(extra[code]);
    const place = bits.symbol(places);
    const distance = distances.bases[place] + (distances.extra[place] ? bits.take(distances.extra[place]) : 0);
    out.copy(distance, length);
  }
  return false;
}

const order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function readCodes(bits: Bits): [Codes, Codes] {
  const symbols = bits.take(5) + 257;
  const all = new Uint8Array(symbols + bits.take(5) + 1);
  const lengths = new Uint8Array(19);
  for (let i = 0, count = bits.take(4) + 4; i < count; i++) lengths[order[i]] = bits.take(3);
  const codes = new Codes(lengths);
  for (let i = 0; i < all.length;) {
    const symbol = bits.symbol(codes);
    if (symbol < 16) {
      all[i++] = symbol;
      continue;
    }
    check(symbol > 16 || i, broken);
    const value = symbol === 16 ? all[i - 1] : 0;
    const count = symbol === 16 ? 3 + bits.take(2) : symbol === 17 ? 3 + bits.take(3) : 11 + bits.take(7);
    check(i + count <= all.length, broken);
    all.fill(value, i, i += count);
  }
  return [new Codes(all.subarray(0, symbols)), new Codes(all.subarray(symbols))];
}

let fixed: [Codes, Codes] | undefined;
const fixedCodes = () => fixed ??= [
  new Codes(Uint8Array.from({ length: 288 }, (_, i) => i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8)), new Codes(new Uint8Array(32).fill(5)),
];

// deflate, and with a window of 64 KiB the variant that zip calls deflate64.
export function* inflate(input: Input, { wide = false, out = new Output(wide ? 1 << 16 : 1 << 15) } = {}): Chunks {
  const bits = new Bits(input);
  for (let last = 0; !last;) {
    last = bits.take(1);
    const type = bits.take(2);
    check(type < 3, broken);
    if (type) {
      const [symbols, places] = type === 1 ? fixedCodes() : readCodes(bits);
      while (!decode(bits, out, symbols, places, wide ? wideLengths : lengths)) yield* out.take();
      continue;
    }
    bits.align();
    const size = input.u16();
    check((input.u16() ^ size) === 0xffff, broken);
    for (const piece of input.pieces(size)) {
      out.append(piece);
      if (out.full) yield* out.take();
    }
  }
  bits.align();
  yield* out.take();
}

// the same with the header and the checksum of zlib.
export function* unzlib(input: Input): Chunks {
  const [method, flags] = [input.byte(), input.byte()];
  check((method & 15) === 8 && (method << 8 | flags) % 31 === 0 && !(flags & 32), broken);
  let sum = 1;
  for (const chunk of inflate(input)) {
    sum = adler32(chunk, sum);
    yield chunk;
  }
  const [a, b] = [input.u16(), input.u16()];
  check((a & 255) * 0x1000000 + (a >> 8 << 16 | (b & 255) << 8 | b >> 8) === sum, broken);
}
