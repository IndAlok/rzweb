import { check, Output, type Chunks, type Input } from './bytes.js';

const broken = 'Its lzma data is damaged.';

// where each group of probabilities begins.
const MATCH = 0;
const REP = 192;
const REP0 = 204;
const REP1 = 216;
const REP2 = 228;
const LONG = 240;
const SLOT = 432;
const PLACE = 688;
const ALIGN = 816;
const LENGTH = 832;
const REPEAT = 1346;
const LITERAL = 1860;

export class Lzma {
  private probs = new Uint16Array(0);
  // the range and the code of the range decoder.
  private readonly coder = new Uint32Array(2);
  private literalContext = 0;
  private literalPlace = 0;
  private placeMask = 0;
  private state = 0;
  private readonly reps = new Uint32Array(4);
  // what was written before the dictionary was cleared does not count.
  private origin = 0;

  constructor(private readonly input: Input, private readonly out: Output) {}

  setProperties(byte: number) {
    check(byte < 225, broken);
    this.literalContext = byte % 9;
    this.literalPlace = Math.floor(byte / 9) % 5;
    this.placeMask = (1 << Math.floor(byte / 45)) - 1;
    this.probs = new Uint16Array(LITERAL + (0x300 << this.literalContext + this.literalPlace));
    this.reset();
  }

  reset() {
    this.probs.fill(1024);
    this.reps.fill(0);
    this.state = 0;
  }

  clearDictionary() {
    this.origin = this.out.total;
  }

  begin() {
    check(!this.input.byte(), broken);
    this.coder[0] = 0xffffffff;
    this.coder[1] = this.input.byte() << 24 | this.input.byte() << 16 | this.input.byte() << 8 | this.input.byte();
  }

  // nothing is left over when a stream is complete.
  get finished() {
    return !this.coder[1];
  }

  private bit(at: number) {
    const { probs, coder } = this;
    const value = probs[at];
    const bound = Math.imul(coder[0] >>> 11, value) >>> 0;
    let bit = 0;
    if (coder[1] < bound) {
      coder[0] = bound;
      probs[at] = value + (2048 - value >> 5);
    } else {
      coder[0] -= bound;
      coder[1] -= bound;
      probs[at] = value - (value >> 5);
      bit = 1;
    }
    if (coder[0] < 0x1000000) this.shift();
    return bit;
  }

  private shift() {
    const { coder, input } = this;
    coder[0] <<= 8;
    coder[1] = coder[1] << 8 | (input.at < input.end ? input.bytes[input.at++] : input.byte());
  }

  private direct(count: number) {
    const { coder } = this;
    let value = 0;
    for (; count; count--) {
      coder[0] >>>= 1;
      const bit = coder[1] >= coder[0] ? 1 : 0;
      if (bit) coder[1] -= coder[0];
      if (coder[0] < 0x1000000) this.shift();
      value = value << 1 | bit;
    }
    return value;
  }

  // the highest bit comes first.
  private tree(at: number, bits: number) {
    let node = 1;
    for (let i = 0; i < bits; i++) node = node << 1 | this.bit(at + node);
    return node - (1 << bits);
  }

  // the lowest bit comes first.
  private turnedTree(at: number, bits: number) {
    let node = 1;
    let value = 0;
    for (let i = 0; i < bits; i++) {
      const bit = this.bit(at + node);
      node = node << 1 | bit;
      value |= bit << i;
    }
    return value;
  }

  private length(at: number, place: number) {
    if (!this.bit(at)) return 2 + this.tree(at + 2 + (place << 3), 3);
    if (!this.bit(at + 1)) return 10 + this.tree(at + 130 + (place << 3), 3);
    return 18 + this.tree(at + 258, 8);
  }

  private literal(position: number) {
    const { out, literalContext, literalPlace, state } = this;
    const previous = position ? out.back(1) : 0;
    const context = ((position & (1 << literalPlace) - 1) << literalContext) + (previous >> 8 - literalContext);
    const at = LITERAL + context * 0x300;
    let node = 1;
    if (state >= 7) {
      let match = out.back(this.reps[0] + 1);
      while (node < 256) {
        const expected = match >> 7 & 1;
        match <<= 1;
        const bit = this.bit(at + (1 + expected << 8) + node);
        node = node << 1 | bit;
        if (bit !== expected) break;
      }
    }
    while (node < 256) node = node << 1 | this.bit(at + node);
    out.put(node & 255);
    this.state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
  }

  // writes up to `limit` bytes in all, or a good part of them. true at the end mark of the stream.
  decode(limit: number) {
    const { out, reps, origin } = this;
    while (!out.full && out.total < limit) {
      const position = out.total - origin;
      const place = position & this.placeMask;
      const { state } = this;
      if (!this.bit(MATCH + (state << 4) + place)) {
        this.literal(position);
        continue;
      }
      let length: number;
      if (this.bit(REP + state)) {
        check(position, broken);
        if (!this.bit(REP0 + state)) {
          if (!this.bit(LONG + (state << 4) + place)) {
            this.state = state < 7 ? 9 : 11;
            check(reps[0] < position, broken);
            out.put(out.back(reps[0] + 1));
            continue;
          }
        } else {
          let distance: number;
          if (!this.bit(REP1 + state)) distance = reps[1];
          else {
            if (!this.bit(REP2 + state)) distance = reps[2];
            else {
              distance = reps[3];
              reps[3] = reps[2];
            }
            reps[2] = reps[1];
          }
          reps[1] = reps[0];
          reps[0] = distance;
        }
        length = this.length(REPEAT, place);
        this.state = state < 7 ? 8 : 11;
      } else {
        reps[3] = reps[2];
        reps[2] = reps[1];
        reps[1] = reps[0];
        length = this.length(LENGTH, place);
        this.state = state < 7 ? 7 : 10;
        const slot = this.tree(SLOT + (Math.min(length - 2, 3) << 6), 6);
        let distance = slot;
        if (slot > 3) {
          const bits = (slot >> 1) - 1;
          distance = (2 | slot & 1) << bits;
          if (slot < 14) distance += this.turnedTree(PLACE + distance - slot, bits);
          else distance = distance + this.direct(bits - 4) * 16 + this.turnedTree(ALIGN, 4);
        }
        reps[0] = distance;
        if (reps[0] === 0xffffffff) return true;
      }
      check(reps[0] < position && out.total + length <= limit, broken);
      out.copy(reps[0] + 1, length);
    }
    return false;
  }
}

// the plain form with its properties before it. without a size it ends with a mark.
export function* unlzma(input: Input, properties: Uint8Array, size?: number): Chunks {
  check(properties.length >= 5, broken);
  const dictionary = properties[1] | properties[2] << 8 | properties[3] << 16 | properties[4] << 24;
  const out = new Output(Math.max(4096, dictionary >>> 0), size);
  const decoder = new Lzma(input, out);
  decoder.setProperties(properties[0]);
  decoder.begin();
  let ended = false;
  while (!ended && (size === undefined || out.total < size)) {
    ended = decoder.decode(size ?? Infinity);
    yield* out.take();
  }
  check(size === undefined ? decoder.finished : out.total === size, broken);
}

export function* unlzma2(input: Input, dictionary: number, size?: number): Chunks {
  const out = new Output(Math.max(4096, dictionary), size);
  const decoder = new Lzma(input, out);
  // the first part has to bring everything.
  let needs = 3;
  for (;;) {
    const control = input.byte();
    if (!control) break;
    const mode = control < 3 ? 4 - control : control >> 5 & 3;
    check(control < 3 || control > 127, broken);
    if (mode === 3) decoder.clearDictionary();
    if (control < 3) {
      check(needs < 3 || mode === 3, broken);
      if (mode === 3) needs = 2;
      for (const piece of input.pieces((input.byte() << 8 | input.byte()) + 1)) {
        out.append(piece);
        if (out.full) yield* out.take();
      }
      continue;
    }
    check(mode >= needs, broken);
    needs = 0;
    const limit = out.total + ((control & 31) << 16 | input.byte() << 8 | input.byte()) + 1;
    const end = (input.byte() << 8 | input.byte()) + 1;
    if (mode > 1) decoder.setProperties(input.byte());
    else if (mode) decoder.reset();
    const from = input.position;
    decoder.begin();
    while (out.total < limit) {
      check(!decoder.decode(limit), broken);
      if (out.full) yield* out.take();
    }
    check(decoder.finished && input.position === from + end, broken);
  }
  yield* out.take();
}
