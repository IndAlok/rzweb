import { CHUNK, check, type Chunks, type Input } from './bytes.js';
import { PrefixCodes } from './prefix.js';

const broken = 'Its bzip2 data is damaged.';

const table = new Int32Array(256);
for (let i = 0; i < 256; i++) {
  let value = i << 24;
  for (let bit = 0; bit < 8; bit++) value = value < 0 ? value << 1 ^ 0x04c11db7 : value << 1;
  table[i] = value;
}

class Bits {
  private hold = 0;
  private held = 0;

  constructor(readonly input: Input) {}

  // the next bits, 24 at most.
  take(count: number) {
    while (this.held < count) {
      this.hold = this.hold << 8 | this.input.byte();
      this.held += 8;
    }
    this.held -= count;
    return this.hold >>> this.held & (1 << count) - 1;
  }

  symbol(codes: PrefixCodes) {
    const { input } = this;
    while (this.held < 20) {
      // behind the end of the file only for looking ahead. taking it is noticed at the checksum.
      this.hold = this.hold << 8 | (input.at < input.end || input.refill() ? input.bytes[input.at++] : this.beyond());
      this.held += 8;
    }
    const next = this.hold >>> this.held - 20 & 0xfffff;
    const entry = codes.find(next);
    this.held -= entry & 31;
    return entry >> 5;
  }

  private added = 0;
  private beyond() {
    check(++this.added < 8, broken);
    return 0;
  }

  align() {
    const unused = (this.held >> 3) - this.added;
    check(unused >= 0, broken);
    this.input.back(unused);
    this.held = this.added = 0;
  }
}

const GROUP = 50;

// one block, sorted. gives the place in `order` where the text begins, its lower byte is the text itself.
function readBlock(bits: Bits, order: Uint32Array) {
  check(!bits.take(1), 'It was packed by a bzip2 of before 1997, in a way that is not supported.');
  const start = bits.take(24);
  const used: number[] = [];
  const ranges = bits.take(16);
  for (let range = 0; range < 16; range++) {
    if (!(ranges >> 15 - range & 1)) continue;
    const row = bits.take(16);
    for (let i = 0; i < 16; i++) if (row >> 15 - i & 1) used.push(range * 16 + i);
  }
  check(used.length, broken);
  const tables = bits.take(3);
  const groups = bits.take(15);
  check(tables > 1 && tables < 7 && groups, broken);
  const recent = [0, 1, 2, 3, 4, 5];
  const choice = new Uint8Array(groups);
  for (let i = 0; i < groups; i++) {
    let place = 0;
    while (bits.take(1)) check(++place < tables, broken);
    recent.unshift(...recent.splice(place, 1));
    choice[i] = recent[0];
  }
  const symbols = used.length + 2;
  const codes = Array.from({ length: tables }, () => {
    const lengths = new Uint8Array(symbols);
    let length = bits.take(5);
    for (let i = 0; i < symbols; i++) {
      while (bits.take(1)) length += bits.take(1) ? -1 : 1;
      check(length > 0 && length < 21, broken);
      lengths[i] = length;
    }
    return new PrefixCodes(lengths, broken);
  });

  const front = Uint8Array.from(used);
  const counts = new Uint32Array(257);
  let size = 0;
  let run = 0;
  let weight = 1;
  for (let group = 0; ; group++) {
    check(group < groups, broken);
    const code = codes[choice[group]];
    let done = false;
    for (let i = 0; i < GROUP; i++) {
      const symbol = bits.symbol(code);
      if (symbol < 2) {
        // the length of a run, written with the digits 1 and 2.
        run += weight << symbol;
        weight *= 2;
        check(run <= order.length, broken);
        continue;
      }
      if (run) {
        check(size + run <= order.length, broken);
        order.fill(front[0], size, size + run);
        counts[front[0] + 1] += run;
        size += run;
        run = 0;
        weight = 1;
      }
      if (symbol === symbols - 1) {
        done = true;
        break;
      }
      check(size < order.length, broken);
      const place = symbol - 1;
      const byte = front[place];
      if (place < 16) for (let k = place; k; k--) front[k] = front[k - 1];
      else front.copyWithin(1, 0, place);
      front[0] = byte;
      counts[byte + 1]++;
      order[size++] = byte;
    }
    if (done) break;
  }
  check(start < size, broken);
  for (let i = 1; i < 257; i++) counts[i] += counts[i - 1];
  for (let i = 0; i < size; i++) order[counts[order[i] & 255]++] |= i << 8;
  return { size, at: order[start] >>> 8 };
}

export function* bunzip2(input: Input): Chunks {
  let order: Uint32Array | undefined;
  const out = new Uint8Array(CHUNK);
  do {
    const bits = new Bits(input);
    check(bits.take(24) === 0x425a68, broken);
    const level = bits.take(8) - 48;
    check(level > 0 && level < 10, broken);
    if (order?.length !== level * 100000) order = new Uint32Array(level * 100000);
    let all = 0;
    for (;;) {
      const magic = [bits.take(24), bits.take(24)];
      const expected = bits.take(16) << 16 | bits.take(16);
      if (magic[0] === 0x177245 && magic[1] === 0x385090) {
        check(expected === all, broken);
        break;
      }
      check(magic[0] === 0x314159 && magic[1] === 0x265359, broken);
      const block = readBlock(bits, order);
      let { at } = block;
      let sum = -1;
      let filled = 0;
      let same = 0;
      let last = -1;
      for (let left = block.size; left; left--) {
        const entry = order[at];
        const byte = entry & 255;
        at = entry >>> 8;
        let count = 1;
        // four equal bytes are followed by a number of further ones.
        if (same === 4) {
          count = byte;
          same = 0;
        } else {
          same = byte === last ? same + 1 : 1;
          last = byte;
        }
        if (filled + count > out.length) {
          for (let i = 0; i < filled; i++) sum = sum << 8 ^ table[sum >>> 24 ^ out[i]];
          yield out.subarray(0, filled);
          filled = 0;
        }
        for (; count; count--) out[filled++] = last;
      }
      for (let i = 0; i < filled; i++) sum = sum << 8 ^ table[sum >>> 24 ^ out[i]];
      check(~sum === expected, 'The checksum of a block is wrong. The file is damaged.');
      yield out.subarray(0, filled);
      all = (all << 1 | all >>> 31) ^ ~sum;
    }
    bits.align();
    input.complete = input.position;
    // another part can follow, and zeros at the very end.
    input.zeros();
  } while (!input.done);
}
