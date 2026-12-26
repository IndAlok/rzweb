import { sameBytes, type ByteSource } from '../fileBytes.js';
import { Crc32, Crc64, crc32, Sha256Sum, type Checksum } from './checksums.js';
import { bytesOf, check, damaged, lastBytes, sameText, viewOf, type Chunks, type Input } from './bytes.js';
import { undoBranches, undoDelta, type branchFilters } from './filters.js';
import { unlzma2 } from './lzma.js';

const broken = 'Its xz data is damaged.';
const wrongSum = 'The checksum of a block is wrong. The file is damaged.';

// how long the checksum of a block is, by its kind.
const sumSizes = [0, 4, 4, 4, 8, 8, 8, 16, 16, 16, 32, 32, 32, 64, 64, 64];
const sums: Record<number, () => Checksum> = { 1: () => new Crc32(), 4: () => new Crc64(), 10: () => new Sha256Sum() };
const branches: Record<number, keyof typeof branchFilters> = { 4: 'x86', 5: 'powerpc', 6: 'itanium', 7: 'arm', 8: 'thumb', 9: 'sparc', 10: 'arm64' };

// numbers of seven bits a byte, up to 63 bits. sizes above 2^53 don't occur.
function number(next: () => number) {
  let value = 0;
  for (let i = 0; ; i++) {
    const byte = next();
    value += (byte & 127) * 2 ** (7 * i);
    if (byte < 128) {
      check((byte || !i) && Number.isSafeInteger(value), broken);
      return value;
    }
    check(i < 8, broken);
  }
}

const magic = [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0];

function readFlags(bytes: Uint8Array) {
  const kind = bytes[7];
  check(magic.every((byte, i) => bytes[i] === byte) && !bytes[6] && kind < 16 && crc32(bytes.subarray(6, 8)) === viewOf(bytes).getUint32(8, true), broken);
  return kind;
}

function* block(input: Input, length: number): Chunks {
  const header = input.take(length * 4 + 3);
  const end = header.length - 4;
  check(crc32(header.subarray(0, end), crc32(Uint8Array.of(length))) === viewOf(header).getUint32(end, true), broken);
  let at = 1;
  const next = () => {
    check(at < end, broken);
    return header[at++];
  };
  const flags = header[0];
  check(!(flags & 0x3c), broken);
  const packed = flags & 64 ? number(next) : undefined;
  const size = flags & 128 ? number(next) : undefined;
  const filters = Array.from({ length: (flags & 3) + 1 }, () => {
    const id = number(next);
    const count = number(next);
    check(count <= end - at, broken);
    const properties = Array.from({ length: count }, next);
    return { id, properties };
  });
  const { id, properties: [dictionary] } = filters.pop()!;
  check(id === 33 && dictionary <= 40, broken);
  const start = input.position;
  let chunks = unlzma2(input, dictionary === 40 ? 0xffffffff : (2 | dictionary & 1) * 2 ** (11 + (dictionary >> 1)), size);
  for (const { id, properties } of filters.reverse()) {
    if (id === 3) chunks = undoDelta(chunks, properties[0] + 1);
    else {
      if (!branches[id]) throw damaged('It was packed with a filter that is not supported.');
      const [a = 0, b = 0, c = 0, d = 0] = properties;
      chunks = undoBranches(chunks, branches[id], (a | b << 8 | c << 16 | d << 24) >>> 0);
    }
  }
  let written = 0;
  for (const chunk of chunks) {
    written += chunk.length;
    yield chunk;
  }
  check((size ?? written) === written && (packed ?? input.position - start) === input.position - start, broken);
}

export function* unxz(input: Input): Chunks {
  do {
    const kind = readFlags(input.take(12));
    const rows: number[] = [];
    for (let length = input.byte(); length; length = input.byte()) {
      const from = input.position - 1;
      const sum = sums[kind]?.();
      let size = 0;
      for (const chunk of block(input, length)) {
        sum?.update(chunk);
        size += chunk.length;
        yield chunk;
      }
      const used = input.position - from;
      for (let i = -used & 3; i; i--) check(!input.byte(), broken);
      const expected = input.take(sumSizes[kind]);
      if (sum) check(sameBytes(sum.digest(), expected), wrongSum);
      rows.push(used + expected.length, size);
    }
    // the index repeats the sizes of all blocks.
    let sum = crc32(Uint8Array.of(0));
    let count = 1;
    const next = () => {
      const byte = input.byte();
      sum = crc32(Uint8Array.of(byte), sum);
      count++;
      return byte;
    };
    check(number(next) * 2 === rows.length, broken);
    for (const value of rows) check(number(next) === value, broken);
    while (count & 3) check(!next(), broken);
    check(input.u32() === sum, broken);
    const footer = input.take(12);
    check(sameText(footer, 'YZ', 10) && footer[9] === kind && viewOf(footer).getUint32(4, true) * 4 === count
      && crc32(footer.subarray(4, 10)) === viewOf(footer).getUint32(0, true), broken);
    input.complete = input.position;
    // zeros may follow in groups of four, and then another stream.
    check(input.zeros() % 4 === 0, broken);
  } while (!input.done);
}

// what comes out, by the index at the end. undefined when only unpacking can tell.
export function xzSize(source: ByteSource): number | undefined {
  if (!lastBytes(source, 32)) return undefined;
  try {
    let size = 0;
    for (let end = source.size; end > 0;) {
      const footer = bytesOf(source, end - 12, 12);
      if (footer.every((byte) => !byte)) {
        end -= 4;
        continue;
      }
      check(sameText(footer, 'YZ', 10), broken);
      const length = (viewOf(footer).getUint32(4, true) + 1) * 4;
      const index = bytesOf(source, end - 12 - length, length);
      let at = 1;
      const next = () => index[at++];
      let packed = 0;
      for (let left = number(next); left; left--) {
        packed += Math.ceil(number(next) / 4) * 4;
        size += number(next);
      }
      end -= 24 + length + packed;
      check(end >= 0, broken);
      readFlags(bytesOf(source, end, 12));
    }
    return size;
  } catch {
    return undefined;
  }
}
