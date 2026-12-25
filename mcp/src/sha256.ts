export async function sha256(data: Uint8Array) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// web crypto needs the whole file in memory at once. this takes it in pieces.
export const constants = new Int32Array(64);
export const start = new Int32Array(8);
const fraction = (value: number) => (value - Math.floor(value)) * 2 ** 32;
for (let candidate = 2, found = 0; found < 64; candidate++) {
  let prime = true;
  for (let factor = 2; factor * factor <= candidate; factor++) if (candidate % factor === 0) prime = false;
  if (!prime) continue;
  if (found < 8) start[found] = fraction(Math.sqrt(candidate));
  constants[found++] = fraction(Math.cbrt(candidate));
}

// the memory of the module: the eight words of the state, then the blocks.
const INPUT = 64;
const ROOM = 2 ** 20;
let compiled: WebAssembly.Module | undefined;

// webassembly hashes two to four times as fast as javascript in the browsers. its one function, run(size), takes whole blocks.
function assemble() {
  const unsigned = (n: number): number[] => n < 128 ? [n] : [n & 127 | 128, ...unsigned(n >>> 7)];
  const signed = (n: number): number[] => n >= -64 && n < 64 ? [n & 127] : [n & 127 | 128, ...signed(n >> 7)];
  const [ADD, AND, OR, XOR, SHIFT, ROTATE] = [0x6a, 0x71, 0x72, 0x73, 0x76, 0x78];
  const number = (n: number) => [0x41, ...signed(n)];
  const get = (local: number) => [0x20, local];
  const set = (local: number) => [0x21, local];
  const setAndGet = (local: number) => [0x22, local];
  const load = (offset: number) => [0x28, 2, ...unsigned(offset)];
  const store = (offset: number) => [0x36, 2, ...unsigned(offset)];
  const rotated = (local: number, by: number) => [...get(local), ...number(by), ROTATE];
  const shifted = (local: number, by: number) => [...get(local), ...number(by), SHIFT];
  const xor = (a: number[], b: number[], c: number[]) => [...a, ...b, XOR, ...c, XOR];

  const [size, at, spare] = [0, 1, 2];
  const register = (i: number) => 3 + (i & 7);
  const word = (i: number) => 11 + (i & 15);
  const each = (count: number, code: (i: number) => number[][]) => Array.from({ length: count }, (_, i) => code(i).flat()).flat();
  const body = [
    ...each(8, (i) => [number(0), load(i * 4), set(register(i))]),
    0x03, 0x40,
    // the words of a block are big-endian.
    ...each(16, (i) => [
      get(at), load(INPUT + i * 4), setAndGet(spare), number(8), [ROTATE], number(0xff00ff00 | 0), [AND],
      rotated(spare, 24), number(0x00ff00ff), [AND, OR], set(word(i)),
    ]),
    ...each(64, (i) => {
      const [a, b, c, d, e, f, g, h] = Array.from({ length: 8 }, (_, k) => register(k - i));
      return [
        ...(i < 16 ? [] : [
          get(word(i)), get(word(i - 7)), [ADD],
          xor(rotated(word(i - 15), 7), rotated(word(i - 15), 18), shifted(word(i - 15), 3)), [ADD],
          xor(rotated(word(i - 2), 17), rotated(word(i - 2), 19), shifted(word(i - 2), 10)), [ADD], set(word(i)),
        ]),
        get(h), xor(rotated(e, 6), rotated(e, 11), rotated(e, 25)), [ADD],
        get(g), get(e), get(f), get(g), [XOR, AND, XOR, ADD],
        number(constants[i]), [ADD], get(word(i)), [ADD], setAndGet(h),
        get(d), [ADD], set(d),
        get(h), xor(rotated(a, 2), rotated(a, 13), rotated(a, 22)), [ADD],
        get(a), get(b), [AND], get(c), get(a), get(b), [OR, AND, OR, ADD], set(h),
      ];
    }),
    ...each(8, (i) => [number(0), get(register(i)), number(0), load(i * 4), [ADD], setAndGet(register(i)), store(i * 4)]),
    // again while there are blocks.
    ...get(at), ...number(64), ADD, ...setAndGet(at), ...get(size), 0x49, 0x0d, 0, 0x0b, 0x0b,
  ];
  const code = [1, 26, 0x7f, ...body];
  const section = (id: number, bytes: number[]) => [id, ...unsigned(bytes.length), ...bytes];
  return new Uint8Array([
    0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...section(1, [1, 0x60, 1, 0x7f, 0]), ...section(3, [1, 0]), ...section(5, [1, 0, 17]),
    ...section(7, [2, 1, 0x6d, 2, 0, 1, 0x72, 0, 0]), ...section(10, [1, ...unsigned(code.length), ...code]),
  ]);
}

export class Sha256 {
  private readonly run: (size: number) => void;
  private readonly state: Int32Array;
  private readonly input: Uint8Array;
  private waiting = 0;
  private size = 0;

  constructor() {
    const { m: memory, r: run } = new WebAssembly.Instance(compiled ??= new WebAssembly.Module(assemble())).exports;
    this.run = run as (size: number) => void;
    this.state = new Int32Array((memory as WebAssembly.Memory).buffer, 0, 8);
    this.input = new Uint8Array((memory as WebAssembly.Memory).buffer, INPUT, ROOM);
    this.state.set(start);
  }

  update(bytes: Uint8Array) {
    this.size += bytes.length;
    for (let at = 0; at < bytes.length;) {
      const piece = bytes.subarray(at, at + ROOM - this.waiting);
      this.input.set(piece, this.waiting);
      this.waiting += piece.length;
      at += piece.length;
      if (this.waiting === ROOM) this.blocks();
    }
    return this;
  }

  digest() {
    const { size } = this;
    const used = size % 64;
    const end = new Uint8Array(used < 56 ? 64 - used : 128 - used);
    end[0] = 0x80;
    const view = new DataView(end.buffer);
    view.setUint32(end.length - 8, Math.floor(size / 2 ** 29));
    view.setUint32(end.length - 4, (size * 8) >>> 0);
    this.update(end);
    if (this.waiting) this.blocks();
    return Array.from(this.state, (word) => (word >>> 0).toString(16).padStart(8, '0')).join('');
  }

  private blocks() {
    this.run(this.waiting);
    this.waiting = 0;
  }
}
