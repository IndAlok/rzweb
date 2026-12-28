import type { ByteSource } from '../fileBytes.js';
import { bytesOf, check, CHUNK, cutOff, part, reaches, sameText, seek, untilOf, viewOf, wholeSize, type Chunks } from './bytes.js';
import { chunksOf, storedContent, text, type Container, type Content, type Format, type Member, type Tools } from './container.js';

const broken = 'A header in this cpio archive is damaged.';

export interface CpioEntry extends Member {
  size: number;
  at: number;
  // the archive that it is in. a starting system often has several in a row.
  from: ByteSource;
  sum?: number;
  index?: number;
}

interface Header {
  size: number;
  step: number;
  mode: number;
  links: number;
  file: string;
  nameSize: number;
  dataSize: number;
  sum?: number;
}

const digits = (bytes: Uint8Array, at: number, size: number, base: number) => {
  let value = 0;
  for (let i = at; i < at + size; i++) {
    const digit = parseInt(String.fromCharCode(bytes[i]), base);
    check(digit >= 0, broken);
    value = value * base + digit;
  }
  return value;
};

const isOld = (head: Uint8Array) => head[0] === 0xc7 && head[1] === 0x71 ? 'little' : head[0] === 0x71 && head[1] === 0xc7 ? 'big' : '';
const isCpio = (head: Uint8Array) => ['070701', '070702', '070707'].some((magic) => sameText(head, magic)) || !!isOld(head);

function readHeader(source: ByteSource, at: number): Header {
  const order = isOld(bytesOf(source, at, 6));
  if (order) {
    const view = viewOf(bytesOf(source, at, 26));
    const word = (i: number) => view.getUint16(i * 2, order === 'little');
    // the higher half of a long number always comes first.
    return { size: 26, step: 2, mode: word(3), links: word(6), file: word(1) + ':' + word(2), nameSize: word(10), dataSize: word(11) * 65536 + word(12) };
  }
  const magic = text(bytesOf(source, at, 6));
  if (magic === '070707') {
    const head = bytesOf(source, at, 76);
    const field = (at: number, size: number) => digits(head, at, size, 8);
    return { size: 76, step: 1, mode: field(18, 6), links: field(36, 6), file: text(head.slice(6, 18)), nameSize: field(59, 6), dataSize: field(65, 11) };
  }
  check(magic === '070701' || magic === '070702', broken);
  const head = bytesOf(source, at, 110);
  const field = (i: number) => digits(head, 6 + i * 8, 8, 16);
  return {
    size: 110, step: 4, mode: field(1), links: field(4), file: text(head.slice(6, 14)) + text(head.slice(62, 78)), nameSize: field(11), dataSize: field(6),
    sum: magic === '070702' ? field(12) : undefined,
  };
}

const up = (at: number, step: number) => Math.ceil(at / step) * step;

export function* cpioMembers(first: ByteSource, tools: Tools, sizeOf?: (index: number) => number, ended?: (at: number) => void, begins?: Tools['begins']): Generator<CpioEntry | undefined, void, void> {
  let source = first;
  let start = 0;
  // files with several names have their bytes only at the last one.
  const waiting = new Map<string, CpioEntry[]>();
  for (let at = 0; ;) {
    for (const _ of seek(source, at)) yield;
    if (source === first && (at - start) % 4 === 0) begins?.(at);
    if (sizeOf && sameText(bytesOf(source, at, 6), '07070X')) {
      const index = digits(bytesOf(source, at + 6, 8), 0, 8, 16);
      const entry = { name: '', size: sizeOf(index), at: at + 16, from: source, index };
      yield entry;
      at = up(entry.at + entry.size, 4);
      continue;
    }
    const { size, step, mode, links, file, nameSize, dataSize, sum } = readHeader(source, at);
    check(nameSize && nameSize <= 65536, broken);
    const name = text(bytesOf(source, at + size, nameSize));
    const data = start + up(at - start + size + nameSize, step);
    at = start + up(data - start + dataSize, step);
    if (name === 'TRAILER!!!') {
      waiting.clear();
      if (source === first) ended?.(at);
      // zeros to the end of the block, and maybe another archive, maybe packed. all in steps of four bytes.
      for (let step = 512, empty = true; empty && reaches(source, at + 4); step = CHUNK) {
        for (const _ of seek(source, at + 3)) yield;
        // only what these four bytes need. what follows can be damaged.
        const block = bytesOf(source, at, Math.min(step, untilOf(source, at + 3) - at));
        let zeros = 0;
        while (zeros < block.length && !block[zeros]) zeros++;
        empty = zeros === block.length;
        at += zeros & ~3;
        yield;
      }
      if (!reaches(source, at + 32)) return;
      if (!isCpio(bytesOf(source, at, 6))) {
        const rest = part(source, at, (yield* wholeSize(source)) - at);
        const inner = tools.unwrap(rest);
        if (!inner || !isCpio(bytesOf(inner, 0, 6))) {
          yield { name: 'rest', size: rest.size, at, from: source };
          return;
        }
        source = inner;
        at = 0;
      }
      start = at;
      continue;
    }
    const entry: CpioEntry = { name, size: dataSize, at: data, from: source, sum };
    const type = mode & 0xf000;
    if (type === 0x4000) entry.kind = 'folder';
    else if (type === 0xa000) {
      entry.kind = 'link';
      delete entry.sum;
      entry.link = text(bytesOf(source, data, Math.min(dataSize, 4096)));
    } else if (type !== 0x8000 && type) entry.kind = 'device';
    else if (links > 1 && step === 4) {
      const others = waiting.get(file) ?? [];
      if (dataSize) {
        for (const other of others) Object.assign(other, { size: dataSize, at: data, sum });
        waiting.delete(file);
      } else {
        others.push(entry);
        waiting.set(file, others);
      }
    }
    yield entry;
    for (const _ of seek(source, at)) yield;
    check(reaches(source, data + dataSize), cutOff);
  }
}

export function cpioContent({ from, at, size, sum }: CpioEntry): Content {
  const content = storedContent(part(from, at, size));
  if (sum === undefined) return content;
  return {
    ...content,
    *unpack(): Chunks {
      let total = 0;
      for (const chunk of chunksOf(from, at, size)) {
        for (const byte of chunk) total = total + byte | 0;
        yield chunk;
      }
      check(total >>> 0 === sum, 'The checksum of this file is wrong. The archive is damaged.');
    },
  };
}

export const cpio: Format = {
  id: 'cpio',
  name: 'Cpio',
  endings: ['.cpio', 'initrd', 'initramfs'],
  matches: isCpio,
  open(source, tools) {
    const container: Container = {
      members: () => cpioMembers(source, tools, undefined, (at) => { container.end = at; }, tools.begins),
      open: (entry: CpioEntry) => cpioContent(entry),
    };
    return container;
  },
};
