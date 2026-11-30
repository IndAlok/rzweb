import { Sha256 } from '../sha256.js';

export interface Checksum {
  update(bytes: Uint8Array): void;
  // the lowest byte first, as the files store it.
  digest(): Uint8Array;
}

const little = (...words: number[]) => new Uint8Array(new Uint32Array(words).buffer);

// eight tables, so that eight bytes take one step.
const crcTables = new Int32Array(256 * 8);
for (let i = 0; i < 256; i++) {
  let value = i;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? value >>> 1 ^ 0xedb88320 : value >>> 1;
  crcTables[i] = value;
}
for (let i = 256; i < crcTables.length; i++) crcTables[i] = crcTables[i - 256] >>> 8 ^ crcTables[crcTables[i - 256] & 255];

// the checksum of zip, gzip, debug links and most others. the result goes back in for the next piece.
export function crc32(bytes: Uint8Array, before = 0) {
  const t = crcTables;
  const whole = bytes.length - 7;
  let crc = ~before;
  let i = 0;
  for (; i < whole; i += 8) {
    crc ^= bytes[i] | bytes[i + 1] << 8 | bytes[i + 2] << 16 | bytes[i + 3] << 24;
    crc = t[1792 + (crc & 255)] ^ t[1536 + (crc >>> 8 & 255)] ^ t[1280 + (crc >>> 16 & 255)] ^ t[1024 + (crc >>> 24)] ^
      t[768 + bytes[i + 4]] ^ t[512 + bytes[i + 5]] ^ t[256 + bytes[i + 6]] ^ t[bytes[i + 7]];
  }
  for (; i < bytes.length; i++) crc = crc >>> 8 ^ t[(crc ^ bytes[i]) & 255];
  return ~crc >>> 0;
}

export class Crc32 implements Checksum {
  private value = 0;
  update(bytes: Uint8Array) {
    this.value = crc32(bytes, this.value);
  }
  digest() {
    return little(this.value);
  }
}

// the 64 bit one of xz, in two halves.
const highs = new Int32Array(1024);
const lows = new Int32Array(1024);
for (let i = 0; i < 1024; i++) {
  let [high, low] = i < 256 ? [0, i] : [highs[i - 256], lows[i - 256]];
  if (i < 256) {
    for (let bit = 0; bit < 8; bit++) {
      const odd = low & 1;
      low = low >>> 1 | high << 31;
      high >>>= 1;
      if (odd) {
        low ^= 0xd7870f42;
        high ^= 0xc96c5795;
      }
    }
  } else [low, high] = [(low >>> 8 | high << 24) ^ lows[low & 255], high >>> 8 ^ highs[low & 255]];
  highs[i] = high;
  lows[i] = low;
}

export class Crc64 implements Checksum {
  private high = -1;
  private low = -1;
  update(bytes: Uint8Array) {
    let { high, low } = this;
    const whole = bytes.length - 3;
    let i = 0;
    for (; i < whole; i += 4) {
      const at = low ^ (bytes[i] | bytes[i + 1] << 8 | bytes[i + 2] << 16 | bytes[i + 3] << 24);
      const [a, b, c, d] = [768 + (at & 255), 512 + (at >>> 8 & 255), 256 + (at >>> 16 & 255), at >>> 24];
      low = high ^ lows[a] ^ lows[b] ^ lows[c] ^ lows[d];
      high = highs[a] ^ highs[b] ^ highs[c] ^ highs[d];
    }
    for (; i < bytes.length; i++) {
      const at = (low ^ bytes[i]) & 255;
      low = (low >>> 8 | high << 24) ^ lows[at];
      high = high >>> 8 ^ highs[at];
    }
    this.high = high;
    this.low = low;
  }
  digest() {
    return little(~this.low, ~this.high);
  }
}

export class Sha256Sum implements Checksum {
  private readonly hash = new Sha256();
  update(bytes: Uint8Array) {
    this.hash.update(bytes);
  }
  digest() {
    return Uint8Array.from(this.hash.digest().match(/../g)!, (byte) => parseInt(byte, 16));
  }
}

// gives whole blocks to a checksum that works on blocks.
abstract class Blocks implements Checksum {
  private readonly rest: Uint8Array;
  private kept = 0;
  protected total = 0;

  constructor(private readonly block: number) {
    this.rest = new Uint8Array(block);
  }
  protected abstract blocks(bytes: Uint8Array): void;
  protected abstract finish(rest: Uint8Array): Uint8Array;

  update(bytes: Uint8Array) {
    this.total += bytes.length;
    let at = 0;
    if (this.kept) {
      at = Math.min(this.block - this.kept, bytes.length);
      this.rest.set(bytes.subarray(0, at), this.kept);
      this.kept += at;
      if (this.kept < this.block) return;
      this.blocks(this.rest);
    }
    const whole = at + Math.floor((bytes.length - at) / this.block) * this.block;
    if (whole > at) this.blocks(bytes.subarray(at, whole));
    this.rest.set(bytes.subarray(whole));
    this.kept = bytes.length - whole;
  }
  digest() {
    return this.finish(this.rest.subarray(0, this.kept));
  }
}

const turn = (value: number, by: number) => value << by | value >>> 32 - by;
const word = (bytes: Uint8Array, i: number) => bytes[i] | bytes[i + 1] << 8 | bytes[i + 2] << 16 | bytes[i + 3] << 24;
const [A1, A2, A3, A4, A5] = [0x9e3779b1, 0x85ebca77, 0xc2b2ae3d, 0x27d4eb2f, 0x165667b1].map((value) => value | 0);

// the checksum of lz4.
export class Xxh32 extends Blocks {
  private readonly lanes = [A1 + A2 | 0, A2, 0, -A1 | 0];
  constructor() {
    super(16);
  }
  protected blocks(bytes: Uint8Array) {
    let [a, b, c, d] = this.lanes;
    const step = (lane: number, at: number) => Math.imul(turn(lane + Math.imul(word(bytes, at), A2) | 0, 13), A1);
    for (let i = 0; i < bytes.length; i += 16) {
      a = step(a, i);
      b = step(b, i + 4);
      c = step(c, i + 8);
      d = step(d, i + 12);
    }
    [this.lanes[0], this.lanes[1], this.lanes[2], this.lanes[3]] = [a, b, c, d];
  }
  protected finish(rest: Uint8Array) {
    const [a, b, c, d] = this.lanes;
    let hash = this.total >= 16 ? turn(a, 1) + turn(b, 7) + turn(c, 12) + turn(d, 18) : A5;
    hash = hash + this.total | 0;
    let i = 0;
    for (; i + 4 <= rest.length; i += 4) hash = Math.imul(turn(hash + Math.imul(word(rest, i), A3) | 0, 17), A4);
    for (; i < rest.length; i++) hash = Math.imul(turn(hash + Math.imul(rest[i], A5) | 0, 11), A1);
    hash = Math.imul(hash ^ hash >>> 15, A2);
    hash = Math.imul(hash ^ hash >>> 13, A3);
    return little(hash ^ hash >>> 16);
  }
}

const mask = 0xffffffffffffffffn;
const [B1, B2, B3, B4, B5] = [0x9e3779b185ebca87n, 0xc2b2ae3d27d4eb4fn, 0x165667b19e3779f9n, 0x85ebca77c2b2ae63n, 0x27d4eb2f165667c5n];
const turn64 = (value: bigint, by: bigint) => (value << by | value >> 64n - by) & mask;

// multiplies two 32 bit numbers and gives the upper half.
function upper(a: number, b: number) {
  const [al, ah, bl, bh] = [a & 0xffff, a >>> 16, b & 0xffff, b >>> 16];
  const middle = ah * bl + (al * bl >>> 16);
  return ah * bh + (middle / 65536 | 0) + ((middle & 0xffff) + al * bh) / 65536 | 0;
}

// the checksum of zstd. the lanes are pairs of 32 bit halves, big numbers are only used for the end. safari 14 has no arrays of them.
export class Xxh64 extends Blocks {
  // low and high half of each lane.
  private readonly lanes = Int32Array.from([B1 + B2, B2, 0n, -B1].flatMap(lane => [lane, lane >> 32n]), half => Number(BigInt.asIntN(32, half)));
  constructor() {
    super(32);
  }
  protected blocks(bytes: Uint8Array) {
    const { lanes } = this;
    for (let i = 0; i < bytes.length; i += 32) {
      for (let lane = 0; lane < 8; lane += 2) {
        const at = i + lane * 4;
        // lane += input * B2
        const [low, high] = [word(bytes, at), word(bytes, at + 4)];
        const product = Math.imul(low, 0x27d4eb4f);
        const sum = lanes[lane] + product | 0;
        const carry = sum >>> 0 < product >>> 0 ? 1 : 0;
        const top = lanes[lane + 1] + upper(low, 0x27d4eb4f) + Math.imul(low, 0xc2b2ae3d) + Math.imul(high, 0x27d4eb4f) + carry | 0;
        // turned left by 31, times B1
        const [a, b] = [sum << 31 | top >>> 1, top << 31 | sum >>> 1];
        lanes[lane] = Math.imul(a, 0x85ebca87);
        lanes[lane + 1] = upper(a, 0x85ebca87) + Math.imul(a, 0x9e3779b1) + Math.imul(b, 0x85ebca87);
      }
    }
  }
  protected finish(rest: Uint8Array) {
    const lanes = [0, 2, 4, 6].map(at => BigInt.asUintN(32, BigInt(this.lanes[at + 1])) << 32n | BigInt.asUintN(32, BigInt(this.lanes[at])));
    const round = (lane: bigint, input: bigint) => turn64(lane + input * B2 & mask, 31n) * B1 & mask;
    let hash = B5;
    if (this.total >= 32) {
      const [a, b, c, d] = lanes;
      hash = turn64(a, 1n) + turn64(b, 7n) + turn64(c, 12n) + turn64(d, 18n) & mask;
      for (const lane of lanes) hash = (hash ^ round(0n, lane)) * B1 + B4 & mask;
    }
    hash = hash + BigInt(this.total) & mask;
    const view = new DataView(rest.buffer, rest.byteOffset, rest.length);
    let i = 0;
    for (; i + 8 <= rest.length; i += 8) hash = turn64(hash ^ round(0n, view.getBigUint64(i, true)), 27n) * B1 + B4 & mask;
    if (i + 4 <= rest.length) {
      hash = turn64(hash ^ BigInt(view.getUint32(i, true)) * B1 & mask, 23n) * B2 + B3 & mask;
      i += 4;
    }
    for (; i < rest.length; i++) hash = turn64(hash ^ BigInt(rest[i]) * B5 & mask, 11n) * B1 & mask;
    hash = (hash ^ hash >> 33n) * B2 & mask;
    hash = (hash ^ hash >> 29n) * B3 & mask;
    const sum = new DataView(new ArrayBuffer(8));
    sum.setBigUint64(0, hash ^ hash >> 32n, true);
    return new Uint8Array(sum.buffer);
  }
}

export function adler32(bytes: Uint8Array, before = 1) {
  let [a, b] = [before & 0xffff, before >>> 16];
  for (let i = 0; i < bytes.length;) {
    // the sums stay below 2^32 for this many bytes.
    for (const end = Math.min(bytes.length, i + 5552); i < end; i++) {
      a += bytes[i];
      b += a;
    }
    a %= 65521;
    b %= 65521;
  }
  return (b << 16 | a) >>> 0;
}
