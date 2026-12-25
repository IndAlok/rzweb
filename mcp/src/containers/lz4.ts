import { sameBytes, type ByteSource } from '../fileBytes.js';
import { CHUNK, check, damaged, Input, Output, type Chunks } from './bytes.js';
import { Xxh32 } from './checksums.js';

const broken = 'Its lz4 data is damaged.';
const wrongSum = 'A checksum is wrong. The file is damaged.';

// one block without a header.
export function* unlz4Block(data: Uint8Array, out: Output): Chunks {
  let at = 0;
  const long = (length: number) => {
    if (length < 15) return length;
    for (;;) {
      check(at < data.length, broken);
      length += data[at];
      if (data[at++] < 255) return length;
    }
  };
  while (at < data.length) {
    const token = data[at++];
    let literals = long(token >> 4);
    check(at + literals <= data.length, broken);
    for (; literals > 0;) {
      const piece = Math.min(literals, CHUNK);
      out.append(data.subarray(at, at += piece));
      literals -= piece;
      if (out.full) yield* out.take();
    }
    // the last literals have no match behind them.
    if (at === data.length) return;
    check(at + 2 <= data.length, broken);
    const distance = data[at] | data[at + 1] << 8;
    at += 2;
    for (let length = long(token & 15) + 4; length > 0; length -= CHUNK) {
      out.copy(distance, Math.min(length, CHUNK));
      if (out.full) yield* out.take();
    }
  }
}

const FRAME = 0x184d2204;
const LEGACY = 0x184c2102;

const skippable = (magic: number) => magic >>> 4 === 0x184d2a5;

function* legacy(input: Input): Chunks {
  const out = new Output(65535);
  while (!input.done) {
    const size = input.u32();
    // linux puts the size of everything behind it.
    if (size === out.total) break;
    // another frame can follow.
    if (size > 8421505) {
      input.back(4);
      break;
    }
    check(size, broken);
    const before = out.total;
    yield* unlz4Block(input.take(size), out);
    check(out.total - before <= 1 << 23, broken);
  }
  yield* out.take();
}

function readHeader(input: Input) {
  const flags = input.byte();
  const sizes = input.byte();
  const header = [flags, sizes];
  check(flags >> 6 === 1 && !(flags & 2) && (sizes & 0x8f) === 0 && sizes >> 4 > 3, broken);
  let size: number | undefined;
  if (flags & 8) {
    const parts = Array.from({ length: 8 }, () => input.byte());
    header.push(...parts);
    size = parts.reduce((sum, byte, i) => sum + byte * 256 ** i, 0);
  }
  if (flags & 1) throw damaged('It was packed with a dictionary that is not in the file.');
  const sum = new Xxh32();
  sum.update(Uint8Array.from(header));
  check(sum.digest()[1] === input.byte(), broken);
  return { size, largest: 1 << 8 + 2 * (sizes >> 4), blockSums: !!(flags & 16), sum: !!(flags & 4) };
}

export function* unlz4(input: Input): Chunks {
  do {
    const magic = input.u32();
    if (magic === LEGACY) {
      yield* legacy(input);
      input.complete = input.position;
      continue;
    }
    if (skippable(magic)) {
      input.take(input.u32());
      continue;
    }
    check(magic === FRAME, broken);
    const { size, largest, blockSums, sum: summed } = readHeader(input);
    const out = new Output(65535, size);
    const sum = new Xxh32();
    const handOn = function* () {
      for (const chunk of out.take()) {
        if (summed) sum.update(chunk);
        yield chunk;
      }
    };
    for (;;) {
      const word = input.u32();
      if (!word) break;
      const length = word & 0x7fffffff;
      check(length <= largest, broken);
      const data = input.take(length);
      if (blockSums) {
        const block = new Xxh32();
        block.update(data);
        check(sameBytes(block.digest(), input.take(4)), wrongSum);
      }
      const before = out.total;
      if (word > 0x7fffffff) {
        for (let at = 0; at < length; at += CHUNK) {
          out.append(data.subarray(at, at + CHUNK));
          yield* handOn();
        }
      } else {
        for (const chunk of unlz4Block(data, out)) {
          if (summed) sum.update(chunk);
          yield chunk;
        }
      }
      check(out.total - before <= largest, broken);
    }
    yield* handOn();
    check(size === undefined || size === out.total, broken);
    if (summed) check(sameBytes(sum.digest(), input.take(4)), wrongSum);
    input.complete = input.position;
  } while (!input.done);
}

export function lz4Size(source: ByteSource) {
  const input = new Input(source);
  try {
    return input.u32() === FRAME ? readHeader(input).size : undefined;
  } catch {
    return undefined;
  }
}
