import { check, cutOff, Output, viewOf } from './bytes.js';
import { PrefixCodes } from './prefix.js';

const broken = 'Its packed data is damaged.';

const slots: Record<number, number> = { 15: 30, 16: 32, 17: 34, 18: 36, 19: 38, 20: 42, 21: 50 };
const extra = Uint8Array.from({ length: 51 }, (_, i) => i < 4 ? 0 : Math.min(17, (i >> 1) - 1));
const bases = new Uint32Array(51);
for (let i = 1; i < 51; i++) bases[i] = bases[i - 1] + (1 << extra[i - 1]);

// the packing of cabinet files. it works on frames of 32 KiB, and each frame has its own packed bytes.
export class Lzx {
  private readonly out: Output;
  private readonly lengths: Uint8Array;
  private readonly runs = new Uint8Array(249);
  private main?: PrefixCodes;
  private long?: PrefixCodes;
  private aligned?: PrefixCodes;
  private readonly recent = [1, 1, 1];
  private kind = 0;
  // how much of the present block is still to come.
  private left = 0;
  private started = false;
  // the size that targets of calls are counted with, 0 when they were left alone.
  private size = 0;

  private data: Uint8Array = new Uint8Array(0);
  private at = 0;
  private hold = 0;
  private held = 0;

  constructor(window: number) {
    check(slots[window], broken);
    this.out = new Output(1 << window);
    this.lengths = new Uint8Array(256 + slots[window] * 8);
  }

  // makes sure of sixteen bits, which come in little endian pairs of bytes.
  private bits(count: number): number {
    if (count > 16) return this.bits(count - 16) * 65536 + this.bits(16);
    while (this.held < count) this.fill();
    this.held -= count;
    return this.hold >>> this.held & (1 << count) - 1;
  }

  private fill() {
    const { data, at } = this;
    // behind the end only for looking ahead.
    check(at < data.length + 4, cutOff);
    this.hold = this.hold << 16 | (data[at] ?? 0) | (data[at + 1] ?? 0) << 8;
    this.at = at + 2;
    this.held += 16;
  }

  private symbol(codes: PrefixCodes | undefined) {
    check(codes, broken);
    // up to sixteen bits, and never more than 32 are held.
    if (this.held < 16) this.fill();
    const entry = codes.find((this.held >= 20 ? this.hold >>> this.held - 20 : this.hold << 20 - this.held) & 0xfffff);
    this.held -= entry & 31;
    check(this.held >= 0, broken);
    return entry >> 5;
  }

  // lengths are stored as differences from the ones of the block before.
  private readLengths(into: Uint8Array, from: number, to: number) {
    const codes = new PrefixCodes(Uint8Array.from({ length: 20 }, () => this.bits(4)), broken);
    for (let i = from; i < to;) {
      let symbol = this.symbol(codes);
      let count = 1;
      if (symbol === 17 || symbol === 18) {
        count = symbol === 17 ? 4 + this.bits(4) : 20 + this.bits(5);
        check(i + count <= to, broken);
        into.fill(0, i, i += count);
        continue;
      }
      if (symbol === 19) {
        count = 4 + this.bits(1);
        symbol = this.symbol(codes);
      }
      check(symbol < 17 && i + count <= to, broken);
      into.fill((into[i] - symbol + 17) % 17, i, i += count);
    }
  }

  private begin() {
    this.kind = this.bits(3);
    this.left = this.bits(24);
    check(this.kind > 0 && this.kind < 4 && this.left, broken);
    if (this.kind === 3) {
      // up to the next pair of bytes, a whole one when it already stands there.
      if (this.held < 16) this.fill();
      this.at -= this.held >> 4 << 1;
      if (this.held === 32) this.at += 2;
      this.hold = this.held = 0;
      check(this.at + 12 <= this.data.length, cutOff);
      const view = viewOf(this.data);
      for (let i = 0; i < 3; i++, this.at += 4) this.recent[i] = view.getUint32(this.at, true);
      return;
    }
    if (this.kind === 2) this.aligned = new PrefixCodes(Uint8Array.from({ length: 8 }, () => this.bits(3)), broken);
    this.readLengths(this.lengths, 0, 256);
    this.readLengths(this.lengths, 256, this.lengths.length);
    this.main = new PrefixCodes(this.lengths, broken);
    this.readLengths(this.runs, 0, 249);
    this.long = new PrefixCodes(this.runs, broken);
  }

  private match(symbol: number) {
    const { recent } = this;
    let length = symbol & 7;
    if (length === 7) length += this.symbol(this.long);
    const slot = symbol >> 3;
    if (slot > 2) {
      let distance = bases[slot] - 2;
      const count = extra[slot];
      if (this.kind === 2 && count > 2) distance += this.bits(count - 3) * 8 + this.symbol(this.aligned);
      else distance += this.bits(count);
      recent[2] = recent[1];
      recent[1] = recent[0];
      recent[0] = distance;
    } else if (slot) [recent[0], recent[slot]] = [recent[slot], recent[0]];
    return length + 2;
  }

  // unpacks the next frame. the bytes are good until the one after it.
  frame(data: Uint8Array, size: number): Uint8Array {
    const { out } = this;
    this.data = data;
    this.at = this.hold = this.held = 0;
    if (!this.started) {
      this.started = true;
      if (this.bits(1)) this.size = this.bits(32);
    }
    const start = out.total;
    const end = start + size;
    while (out.total < end) {
      if (!this.left) this.begin();
      const stop = Math.min(end, out.total + this.left);
      const from = out.total;
      if (this.kind === 3) {
        const count = stop - from;
        check(this.at + count <= data.length, cutOff);
        out.append(data.subarray(this.at, this.at += count));
        // a block of an odd size is filled up.
        if (count === this.left) this.at += this.at & 1;
      } else {
        while (out.total < stop) {
          const symbol = this.symbol(this.main);
          if (symbol < 256) out.put(symbol);
          else {
            const length = this.match(symbol - 256);
            check(out.total + length <= stop, broken);
            out.copy(this.recent[0], length);
          }
        }
      }
      this.left -= stop - from;
    }
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const chunk of out.take()) {
      bytes.set(chunk, at);
      at += chunk.length;
    }
    if (this.size && start < 2 ** 30) this.restore(bytes, start);
    return bytes;
  }

  // the targets of calls were made absolute.
  private restore(bytes: Uint8Array, start: number) {
    const view = viewOf(bytes);
    for (let i = 0; i < bytes.length - 10; i++) {
      if (bytes[i] !== 0xe8) continue;
      const place = start + i;
      const target = view.getInt32(i + 1, true);
      if (target >= -place && target < this.size) view.setInt32(i + 1, target >= 0 ? target - place : target + this.size, true);
      i += 4;
    }
  }
}
