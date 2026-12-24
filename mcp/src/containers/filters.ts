import { check, viewOf, type Chunks, type Input } from './bytes.js';

// packers write the targets of branches as absolute addresses, so that equal targets look equal. this puts the distances back.
// it gets the bytes, where to stop and the address of the first one, and says how many it is done with.
type Convert = (data: Uint8Array, end: number, address: number) => number;

const extreme = (byte: number) => byte === 0 || byte === 255;

function x86(): Convert {
  // which of the three bytes before looked like an opcode and was left alone.
  let mask = 0;
  return (data, end, address) => {
    let i = 0;
    while (i + 4 < end) {
      const near = 32 - Math.clz32(mask);
      if ((data[i] & 0xfe) !== 0xe8) mask = mask << 1 & 7;
      else if (!extreme(data[i + 4]) || mask & mask - 1 || mask && extreme(data[i + 4 - near])) mask = mask << 1 & 7 | 1;
      else {
        let value = data[i + 1] | data[i + 2] << 8 | data[i + 3] << 16 | data[i + 4] << 24;
        for (;;) {
          value = value - address - i - 5 | 0;
          if (!mask || !extreme(value >>> 24 - near * 8 & 255)) break;
          value ^= 2 ** (32 - near * 8) - 1;
        }
        data[i + 1] = value;
        data[i + 2] = value >> 8;
        data[i + 3] = value >> 16;
        data[i + 4] = value >> 24 & 1 ? 255 : 0;
        i += 4;
        mask = 0;
      }
      i++;
    }
    return i;
  };
}

// calls that lie on whole words.
const words = (step: number, change: (view: DataView, i: number, address: number) => void) => (): Convert => (data, end, address) => {
  const view = viewOf(data);
  let i = 0;
  for (; i + step <= end; i += step) change(view, i, address + i);
  return i;
};

const arm = words(4, (view, i, address) => {
  const word = view.getUint32(i, true);
  if (word >>> 24 === 0xeb) view.setUint32(i, 0xeb000000 | word - (address + 8 >>> 2) & 0xffffff, true);
});

const arm64 = words(4, (view, i, address) => {
  const word = view.getUint32(i, true);
  if (word >>> 26 === 0x25) view.setUint32(i, 0x94000000 | word - (address >>> 2) & 0x3ffffff, true);
  else if ((word & 0x9f000000) >>> 0 === 0x90000000) {
    const pages = word >>> 29 & 3 | word >>> 3 & 0x1ffffc;
    if (pages + 0x20000 & 0x1c0000) return;
    const value = pages - Math.floor(address / 4096);
    view.setUint32(i, word & 0x9000001f | (value & 3) << 29 | (value & 0x3fffc) << 3 | -(value & 0x20000) & 0xe00000, true);
  }
});

const powerpc = words(4, (view, i, address) => {
  const word = view.getUint32(i);
  if ((word & 0xfc000003) >>> 0 === 0x48000001) view.setUint32(i, 0x48000001 | word - address & 0x3fffffc);
});

const sparc = words(4, (view, i, address) => {
  const word = view.getUint32(i);
  if (word >>> 22 !== 0x100 && word >>> 22 !== 0x1ff) return;
  const value = (word << 2) - address >>> 2;
  view.setUint32(i, -(value >>> 22 & 1) << 22 & 0x3fffffff | value & 0x3fffff | 0x40000000);
});

const thumb = (): Convert => (data, end, address) => {
  let i = 0;
  for (; i + 4 <= end; i += 2) {
    if ((data[i + 1] & 0xf8) !== 0xf0 || (data[i + 3] & 0xf8) !== 0xf8) continue;
    const target = ((data[i + 1] & 7) << 19 | data[i] << 11 | (data[i + 3] & 7) << 8 | data[i + 2]) << 1;
    const value = target - address - i - 4 >> 1;
    data[i + 1] = 0xf0 | value >> 19 & 7;
    data[i] = value >> 11;
    data[i + 3] = 0xf8 | value >> 8 & 7;
    data[i + 2] = value;
    i += 2;
  }
  return i;
};

// which of its three slots can hold a branch, for each kind of bundle.
const slots = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 4, 6, 6, 0, 0, 7, 7, 4, 4, 0, 0, 4, 4, 0, 0];
const itanium = words(16, (view, i, address) => {
  for (let slot = 0; slot < 3; slot++) {
    if (!(slots[view.getUint8(i) & 31] >> slot & 1)) continue;
    // 41 bits from here on, the lower 13 of them have no part of the target.
    const bit = 5 + slot * 41;
    const at = i + (bit >> 3);
    const shift = BigInt(bit & 7);
    let word = 0n;
    for (let k = 0; k < 6; k++) word |= BigInt(view.getUint8(at + k)) << BigInt(8 * k);
    const code = word >> shift;
    if ((code >> 37n & 15n) !== 5n || code >> 9n & 7n) continue;
    const target = Number(code >> 13n & 0xfffffn | (code >> 36n & 1n) << 20n);
    const value = BigInt((target << 4) - address >> 4 & 0x1fffff);
    const changed = code & ~(0x8fffffn << 13n) | (value & 0xfffffn) << 13n | value >> 20n << 36n;
    word = word & (1n << shift) - 1n | changed << shift;
    for (let k = 0; k < 6; k++) view.setUint8(at + k, Number(word >> BigInt(8 * k) & 255n));
  }
});

export const branchFilters: Record<string, () => Convert> = { x86, powerpc, itanium, arm, thumb, sparc, arm64 };

export function* undoBranches(chunks: Iterable<Uint8Array>, filter: keyof typeof branchFilters, start = 0): Chunks {
  const convert = branchFilters[filter]();
  let data = new Uint8Array(0);
  let filled = 0;
  let address = start;
  for (const chunk of chunks) {
    if (filled + chunk.length > data.length) {
      const larger = new Uint8Array(filled + chunk.length + 64);
      larger.set(data.subarray(0, filled));
      data = larger;
    }
    data.set(chunk, filled);
    filled += chunk.length;
    const done = convert(data, filled, address);
    if (done) yield data.subarray(0, done);
    data.copyWithin(0, done, filled);
    filled -= done;
    address = address + done >>> 0;
  }
  // the last few bytes are too short for a branch.
  if (filled) yield data.subarray(0, filled);
}

// each byte was stored as the difference from the one that many places before.
export function* undoDelta(chunks: Iterable<Uint8Array>, distance: number): Chunks {
  const before = new Uint8Array(distance);
  let at = 0;
  for (const chunk of chunks) {
    const bytes = new Uint8Array(chunk.length);
    for (let i = 0; i < chunk.length; i++) {
      bytes[i] = before[at] += chunk[i];
      at = at + 1 === distance ? 0 : at + 1;
    }
    yield bytes;
  }
}

// the filter of 7-zip that keeps the targets of calls and jumps in streams of their own.
export function* undoBcj2(main: Input, calls: Input, jumps: Input, coder: Input, size: number): Chunks {
  const probs = new Uint16Array(258).fill(1024);
  const out = new Uint8Array(1 << 16);
  check(!coder.byte(), 'Its packed program is damaged.');
  let range = 0xffffffff;
  let code = (coder.byte() << 24 | coder.byte() << 16 | coder.byte() << 8 | coder.byte()) >>> 0;
  let filled = 0;
  let previous = 0;
  for (let done = 0; done < size;) {
    const byte = main.byte();
    out[filled++] = byte;
    done++;
    if ((byte & 0xfe) === 0xe8 || previous === 0x0f && (byte & 0xf0) === 0x80) {
      const at = byte === 0xe8 ? previous : byte === 0xe9 ? 256 : 257;
      const bound = (range >>> 11) * probs[at];
      const moved = code >= bound;
      if (moved) {
        range -= bound;
        code -= bound;
        probs[at] -= probs[at] >> 5;
      } else {
        range = bound;
        probs[at] += 2048 - probs[at] >> 5;
      }
      if (range < 0x1000000) {
        range *= 256;
        code = code * 256 + coder.byte();
      }
      previous = byte;
      if (moved) {
        const from = byte === 0xe8 ? calls : jumps;
        const value = (from.byte() << 24 | from.byte() << 16 | from.byte() << 8 | from.byte()) - done - 4;
        for (let i = 0; i < 4 && done < size; i++, done++) out[filled++] = value >> 8 * i;
        previous = value >>> 24;
      }
    } else previous = byte;
    if (filled > out.length - 8) {
      yield out.subarray(0, filled);
      filled = 0;
    }
  }
  yield out.subarray(0, filled);
}
