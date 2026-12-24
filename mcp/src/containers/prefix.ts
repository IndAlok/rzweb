import { check, damaged } from './bytes.js';

const FAST = 10;

// a prefix code whose first bit is the highest one, up to twenty bits long.
export class PrefixCodes {
  // symbol << 5 | length for the next ten bits. 0 stands for a longer code.
  private readonly table = new Uint16Array(1 << FAST);
  // the first number of the next twenty bits that needs a longer code.
  private readonly limits = new Int32Array(22);
  private readonly offsets = new Int32Array(22);
  private readonly symbols: Uint16Array;

  constructor(lengths: Uint8Array, private readonly broken: string) {
    const { table, limits, offsets } = this;
    const counts = new Uint16Array(22);
    for (const length of lengths) counts[length]++;
    const places = new Uint16Array(23);
    for (let length = 1, code = 0; length < 21; length++, code <<= 1) {
      places[length + 1] = places[length] + counts[length];
      offsets[length] = places[length] - code;
      code += counts[length];
      check(code <= 1 << length, broken);
      limits[length] = code << 20 - length;
    }
    this.symbols = new Uint16Array(places[21]);
    lengths.forEach((length, symbol) => { if (length) this.symbols[places[length]++] = symbol; });
    for (let bits = 0; bits < 1 << FAST; bits++) {
      for (let length = 1; length <= FAST; length++) {
        if (bits << 20 - FAST >= limits[length]) continue;
        table[bits] = this.symbols[offsets[length] + (bits >> FAST - length)] << 5 | length;
        break;
      }
    }
  }

  // symbol << 5 | length for the next twenty bits.
  find(bits: number) {
    const entry = this.table[bits >> 20 - FAST];
    if (entry) return entry;
    for (let length = FAST + 1; length < 21; length++)
      if (bits < this.limits[length]) return this.symbols[this.offsets[length] + (bits >> 20 - length)] << 5 | length;
    throw damaged(this.broken);
  }
}
