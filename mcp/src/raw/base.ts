// where the bytes of a file without a header belong in memory. addresses that are written down in it have to lead to
// the beginning of something: a text or a function.

export interface Bytes {
  bytes: Uint8Array;
  arch: string;
  bits: number;
  bigEndian: boolean;
}

type Pattern = [mask: number, value: number];
interface Shape {
  // how many bytes the words of its code have.
  width: 1 | 2 | 4;
  // the ends of a function, and how much more of it follows them.
  ends?: Pattern[];
  delay?: number;
  begins?: Pattern[];
  // an instruction with an absolute address behind it: its first byte or word, and whether the higher byte comes first.
  calls?: { codes: number[]; size: 2 | 4 };
  // instructions that are everywhere and could be taken for addresses.
  code?: Pattern;
}

const all = 0xffffffff;
const shapes: Record<string, Shape> = {
  'arm/16': { width: 2, begins: [[0xff00, 0xb500], [0xffff, 0xe92d]], ends: [[0xffff, 0x4770], [0xff00, 0xbd00]] },
  'arm/32': { width: 4, begins: [[0xffff4000, 0xe92d4000]], ends: [[all, 0xe12fff1e], [0xffff8000, 0xe8bd8000]], code: [0xf0000000, 0xe0000000] },
  'arm/64': { width: 4, begins: [[0xffc07fff, 0xa9807bfd]], ends: [[all, 0xd65f03c0]] },
  // the code is what works with the stack.
  mips: { width: 4, begins: [[0xffff8000, 0x27bd8000], [0xffff8000, 0x67bd8000]], ends: [[all, 0x03e00008]], delay: 4, code: [0x03e00000, 0x03a00000] },
  ppc: { width: 4, begins: [[0xffff8000, 0x94218000], [0xffff8003, 0xf8218001]], ends: [[all, 0x4e800020]] },
  riscv: { width: 2, ends: [[0xffff, 0x8082]] },
  sparc: { width: 4, begins: [[0xfffff000, 0x9de3b000]], ends: [[all, 0x81c3e008], [all, 0x81c7e008]], delay: 4 },
  loongarch: { width: 4, ends: [[all, 0x4c000020]] },
  sysz: { width: 2, ends: [[0xffff, 0x07fe]] },
  m68k: { width: 2, begins: [[0xffff, 0x4e56]], ends: [[0xffff, 0x4e75]], calls: { codes: [0x4eb9, 0x4ef9], size: 4 } },
  sh: { width: 2, begins: [[0xffff, 0x4f22]], ends: [[0xffff, 0x000b]], delay: 2 },
  msp430: { width: 2, ends: [[0xffff, 0x4130]], calls: { codes: [0x12b0], size: 2 } },
  v850: { width: 2, ends: [[0xffff, 0x007f]] },
  tricore: { width: 2, ends: [[0xffff, 0x9000]] },
  h8300: { width: 2, ends: [[0xffff, 0x5470]] },
  x86: { width: 1, ends: [[0xff, 0xc3]] },
  z80: { width: 1, ends: [[0xff, 0xc9]], calls: { codes: [0xcd, 0xc3], size: 2 } },
  gb: { width: 1, ends: [[0xff, 0xc9]], calls: { codes: [0xcd, 0xc3], size: 2 } },
  i8080: { width: 1, ends: [[0xff, 0xc9]], calls: { codes: [0xcd, 0xc3], size: 2 } },
  6502: { width: 1, ends: [[0xff, 0x60]], calls: { codes: [0x20, 0x4c], size: 2 } },
  8051: { width: 1, ends: [[0xff, 0x22]], calls: { codes: [0x12, 0x02], size: 2 } },
  m680x: { width: 1, ends: [[0xff, 0x39]], calls: { codes: [0xbd, 0x7e], size: 2 } },
};
export const shapeOf = (arch: string, bits: number): Shape | undefined => shapes[`${arch}/${bits}`] ?? shapes[arch];

const fits = (value: number, [mask, wanted]: Pattern) => (value & mask) >>> 0 === wanted;

const reader = ({ bytes, bigEndian }: Bytes, width: number) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  return width === 1 ? (at: number) => bytes[at] : width === 2 ? (at: number) => view.getUint16(at, !bigEndian) : (at: number) => view.getUint32(at, !bigEndian);
};

// texts that end with a zero.
function texts(bytes: Uint8Array) {
  const found: number[] = [];
  let from = -1;
  for (let i = 0; i <= bytes.length; i++) {
    const byte = bytes[i];
    if (byte >= 32 && byte < 127 || byte > 8 && byte < 14) {
      if (from < 0) from = i;
      continue;
    }
    if (from >= 0 && !byte && i - from > 3) found.push(from);
    from = -1;
  }
  return found;
}

function functions(file: Bytes, shape: Shape) {
  const { width, ends = [], delay = 0, begins = [] } = shape;
  const read = reader(file, width);
  const { length } = file.bytes;
  const found: number[] = [];
  for (let at = 0; at + width <= length; at += width) {
    const value = read(at);
    if (begins.some((one) => fits(value, one))) found.push(at);
    else if (ends.some((one) => fits(value, one))) {
      // the next one can begin on a round place.
      let next = at + width + delay;
      for (let i = 0; i < 16 && next < length && [0, 0xff, 0x90, 0xcc].includes(file.bytes[next]); i++) next++;
      if (next < length) found.push(next - next % width);
    }
  }
  return found;
}

// addresses that two instructions put together, by the way the processor writes them.
function pairs(file: Bytes, add: (value: number) => void) {
  const { arch, bits } = file;
  const read = reader(file, 4);
  const high = new Map<number, number>();
  const signed = (value: number, width: number) => value << 32 - width >> 32 - width;
  // the register, the upper part and the way to finish it, or the register and the lower part.
  const parts: Record<string, (word: number) => { set?: [number, number]; use?: [number, number] } | undefined> = {
    mips: (word) => word >>> 21 === 0x1e0 ? { set: [word >> 16 & 31, (word & 0xffff) * 65536] }
      : [8, 9, 24, 25, 32, 33, 35, 36, 37, 40, 41, 43, 55, 63].includes(word >>> 26) ? { use: [word >> 21 & 31, signed(word, 16)] }
        : word >>> 26 === 13 ? { use: [word >> 21 & 31, word & 0xffff] } : undefined,
    ppc: (word) => (word & 0xfc1f0000) >>> 0 === 0x3c000000 ? { set: [word >> 21 & 31, (word & 0xffff) * 65536] }
      : word >>> 26 === 14 || word >>> 26 > 31 && word >>> 26 < 56 ? { use: [word >> 16 & 31, signed(word, 16)] }
        : word >>> 26 === 24 ? { use: [word >> 21 & 31, word & 0xffff] } : undefined,
    sparc: (word) => word >>> 30 === 0 && (word >> 22 & 7) === 4 ? { set: [word >> 25 & 31, (word & 0x3fffff) * 1024] }
      : word >>> 31 && word & 0x2000 && [0, 2].includes(word >>> 30 === 2 ? word >> 19 & 63 : 0) ? { use: [word >> 14 & 31, signed(word, 13)] } : undefined,
    riscv: (word) => (word & 127) === 0x37 ? { set: [word >> 7 & 31, (word & 0xfffff000) >>> 0] }
      : [0x13, 0x03].includes(word & 127) ? { use: [word >> 15 & 31, word >> 20] } : (word & 127) === 0x23 ? { use: [word >> 15 & 31, word >> 25 << 5 | word >> 7 & 31] } : undefined,
    arm: (word) => (word & 0x0ff00000) === 0x03000000 ? { set: [word >> 12 & 15, word >> 4 & 0xf000 | word & 0xfff] }
      : (word & 0x0ff00000) === 0x03400000 ? { use: [word >> 12 & 15, (word >> 4 & 0xf000 | word & 0xfff) * 65536] } : undefined,
    loongarch: (word) => word >>> 25 === 0xa ? { set: [word & 31, (word >> 5 & 0xfffff) * 4096] }
      : word >>> 22 === 0xe ? { use: [word >> 5 & 31, word >> 10 & 0xfff] } : word >>> 22 === 0xa || word >>> 22 === 0xb ? { use: [word >> 5 & 31, signed(word >> 10, 12)] } : undefined,
  };
  const split = arch === 'arm' && bits !== 32 ? undefined : parts[arch];
  if (!split) return;
  const step = arch === 'riscv' ? 2 : 4;
  for (let at = 0; at + 4 <= file.bytes.length; at += step) {
    const { set, use } = split(read(at)) ?? {};
    // an upper part of zero is a plain number.
    if (set?.[1]) high.set(set[0], set[1]);
    else if (set) high.delete(set[0]);
    const known = use && high.get(use[0]);
    if (known !== undefined) add(known + use![1]);
  }
}

function addresses(file: Bytes, shape: Shape | undefined) {
  const { arch, bits, bytes, bigEndian } = file;
  const found = new Set<number>();
  // small numbers are everywhere.
  const add = (value: number) => { if (Math.abs(value) > 255) found.add(value); };
  const size = bits === 64 ? 8 : bits === 32 || arch === 'arm' ? 4 : 2;
  const { width = Math.min(size, 4), calls, code } = shape ?? {};
  if (calls) {
    const read = reader(file, width);
    const operand = reader(file, calls.size);
    for (let at = 0; at + width + calls.size <= bytes.length; at += width) if (calls.codes.includes(read(at))) add(operand(at + width));
  }
  if (size > 2 || !calls) {
    const read = reader(file, size > 2 ? 4 : 2);
    for (let at = 0; at + size <= bytes.length; at += Math.min(width, size)) {
      const low = read(at + (size === 8 && bigEndian ? 4 : 0));
      // the upper half of all addresses counts as negative, so that every one of them is exact.
      const high = size === 8 ? read(at + (bigEndian ? 0 : 4)) | 0 : 0;
      if (high >= -0x8000 && high < 0x8000 && !(code && fits(low, code))) add(high * 2 ** 32 + low);
    }
  }
  pairs(file, add);
  return found;
}

export interface Base {
  base: number;
  // how many addresses lead to a beginning, and how many of these are texts.
  hits: number;
  texts: number;
}

// the last bits of a number that are zero.
const round = (value: number) => value ? Math.min(20, 31 - Math.clz32(value % 2 ** 32 & -(value % 2 ** 32) || 2 ** 31)) : 20;

// undefined when nothing in the file tells it.
export function findBase(file: Bytes): Base | undefined {
  const { arch, bits, bytes } = file;
  const shape = shapeOf(arch, bits);
  const thumb = arch === 'arm' && bits === 16;
  const strings = texts(bytes);
  const starts = [...new Set(strings.concat(shape ? functions(file, shape).map((at) => thumb ? at + 1 : at) : []))];
  const values = Float64Array.from(addresses(file, shape)).sort();
  const topmost = bits < 32 && !thumb ? 2 ** 16 : bits < 64 ? 2 ** 32 : 2 ** 47;
  // how many addresses would lead into the file.
  const within = (base: number) => below(values, base + bytes.length) - below(values, base);
  for (const step of [4096, 256, 16]) {
    // so many of them hide the right one.
    if (starts.length * values.length / step > 4e6) break;
    const places = new Map<number, number[]>();
    for (const at of starts) {
      const rest = at % step;
      const list = places.get(rest);
      if (list) list.push(at);
      else places.set(rest, [at]);
    }
    const votes = new Map<number, number>();
    for (const value of values) for (const at of places.get(modulo(value, step)) ?? []) {
      const base = value - at;
      if (base >= -topmost && base + bytes.length <= topmost && (base >= 0 || bits === 64 && base + bytes.length <= 0)) votes.set(base, (votes.get(base) ?? 0) + 1);
    }
    // by chance an address leads to a beginning as often as there are beginnings.
    const width = Math.min(shape?.width ?? 1, 4);
    const chance = Math.min(0.5, starts.length * width / bytes.length);
    const found: { base: number; hits: number; worth: number }[] = [];
    for (const [base, hits] of votes) {
      if (hits < 2) continue;
      const share = hits / within(base) / chance;
      if (share > 1) found.push({ base, hits, worth: hits * Math.log(share) + round(base) * Math.LN2 });
    }
    found.sort((a, b) => b.worth - a.worth);
    const [best, ...others] = found;
    // a table that repeats itself fits a little when it is moved, and by chance some address fits everywhere.
    const clear = best && others.slice(0, 50).every(({ base, worth }) => best.worth > (Math.abs(base - best.base) < bytes.length ? worth + 4 : worth * 1.5));
    if (clear && best.worth > (topmost === 2 ** 16 ? 40 : step < 4096 ? 24 : 15)) {
      const known = new Set(values);
      return { base: best.base, hits: best.hits, texts: strings.filter((at) => known.has(best.base + at)).length };
    }
  }
  return undefined;
}

const modulo = (value: number, step: number) => (value % step + step) % step;

// how many of the sorted values are smaller.
function below(values: Float64Array, limit: number) {
  let [from, to] = [0, values.length];
  while (from < to) {
    const middle = from + to >> 1;
    if (values[middle] < limit) from = middle + 1;
    else to = middle;
  }
  return from;
}
