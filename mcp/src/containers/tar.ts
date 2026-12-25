import type { ByteSource } from '../fileBytes.js';
import { bytesOf, check, cutOff, part, reaches, sameText, seek, type Chunks } from './bytes.js';
import { chunksOf, nameOf, storedContent, text, type Content, type Format, type Member } from './container.js';

const broken = 'A header in this tar file is damaged.';

export interface TarEntry extends Member {
  at: number;
  packed: number;
  // where its pieces belong when the holes of the file were left out: place, size, place, size.
  map?: number[];
}

function number(block: Uint8Array, at: number, size: number) {
  if (block[at] & 128) {
    // a large number, high byte first.
    check(block[at] === 128, broken);
    let value = 0;
    for (let i = 1; i < size; i++) value = value * 256 + block[at + i];
    check(Number.isSafeInteger(value), broken);
    return value;
  }
  let digits = '';
  for (let i = at; i < at + size && (block[i] || !digits); i++) if (block[i] && block[i] !== 32) digits += String.fromCharCode(block[i]);
  check(/^[0-7]*$/.test(digits), broken);
  return parseInt(digits || '0', 8);
}

function isHeader(block: Uint8Array) {
  if (block.length < 512 || !block[0] && !sameText(block, 'ustar', 257)) return false;
  let sum = 0;
  let signed = 0;
  for (let i = 0; i < 512; i++) {
    const byte = i >= 148 && i < 156 ? 32 : block[i];
    sum += byte;
    signed += byte << 24 >> 24;
  }
  try {
    const expected = number(block, 148, 8);
    return expected === sum || expected === signed;
  } catch {
    return false;
  }
}

const upTo = (size: number) => Math.ceil(size / 512) * 512;

// "length key=value\n" again and again.
function records(bytes: Uint8Array, into: Map<string, string>, pieces: number[]) {
  for (let at = 0; at < bytes.length;) {
    const space = bytes.indexOf(32, at);
    const size = space < 0 ? 0 : Number(nameOf(bytes.subarray(at, space)));
    const end = at + size;
    const equals = bytes.indexOf(61, space);
    check(size > 3 && end <= bytes.length && equals > space && equals < end && bytes[end - 1] === 10, broken);
    const key = nameOf(bytes.subarray(space + 1, equals));
    const value = nameOf(bytes.subarray(equals + 1, end - 1));
    // the oldest form for files with holes repeats its keys.
    if (key === 'GNU.sparse.offset' || key === 'GNU.sparse.numbytes') pieces.push(Number(value));
    else into.set(key, value);
    at = end;
  }
}

function checkMap(map: number[], size: number, packed: number) {
  let end = 0;
  let sum = 0;
  for (let i = 0; i < map.length; i += 2) {
    const [at, length] = [map[i], map[i + 1]];
    check(Number.isSafeInteger(at) && Number.isSafeInteger(length) && at >= end && length >= 0, broken);
    end = at + length;
    sum += length;
  }
  check(map.length % 2 === 0 && end <= size && sum <= packed, broken);
}

// gives where it ends.
export function* tarMembers(source: ByteSource): Generator<TarEntry | undefined, number, void> {
  const shared = new Map<string, string>();
  let own = new Map<string, string>();
  let pieces: number[] = [];
  let longName: string | undefined;
  let longLink: string | undefined;
  // where the data of the last one ends.
  let end = 0;
  for (let at = 0; ;) {
    for (const _ of seek(source, at)) yield;
    if (!reaches(source, at + 1)) {
      check(reaches(source, end), cutOff);
      return end;
    }
    const header = bytesOf(source, at, 512);
    if (header.every((byte) => !byte)) return at + 1024;
    check(isHeader(header), `The header at ${at.toLocaleString('en')} bytes is damaged.`);
    const type = String.fromCharCode(header[156] || 48);
    let packed = number(header, 124, 12);
    const start = at + 512;
    if ('xgLKN'.includes(type) || type === 'X') {
      check(packed <= 1 << 24, broken);
      const bytes = bytesOf(source, start, packed);
      if (type === 'L') longName = text(bytes);
      else if (type === 'K') longLink = text(bytes);
      else if (type !== 'N') records(bytes, type === 'g' ? shared : own, pieces);
      at = start + upTo(packed);
      continue;
    }
    const field = (key: string) => own.get(key) ?? shared.get(key);
    const prefix = sameText(header, 'ustar\0', 257) ? text(header.subarray(345, 500)) : '';
    let name = field('path') ?? longName ?? (prefix && prefix + '/') + text(header.subarray(0, 100));
    const link = field('linkpath') ?? longLink ?? text(header.subarray(157, 257));
    if (field('size')) packed = Number(field('size'));
    check(Number.isSafeInteger(packed) && packed >= 0, broken);
    // these have no data of their own, whatever the size says.
    if ('123456'.includes(type)) packed = 0;
    const entry: TarEntry = { name, size: packed, at: start, packed };
    let next = start + upTo(packed);
    if (type === 'S') {
      const map: number[] = [];
      let block = header;
      let more = header[482];
      for (let from = 386, count = 4; ; from = 0, count = 21) {
        for (let i = from; i < from + count * 24; i += 24) if (block[i]) map.push(number(block, i, 12), number(block, i + 12, 12));
        if (!more) break;
        block = bytesOf(source, entry.at, 512);
        entry.at += 512;
        more = block[504];
      }
      next = entry.at + upTo(packed);
      entry.size = number(header, 483, 12);
      entry.map = map;
    } else if (field('GNU.sparse.major') === '1') {
      const [begin, map] = readMap(source, start);
      entry.at = begin;
      entry.packed -= begin - start;
      entry.map = map;
    } else if (field('GNU.sparse.map') !== undefined) entry.map = field('GNU.sparse.map')!.split(',').filter(Boolean).map(Number);
    else if (pieces.length) entry.map = pieces;
    if (entry.map) {
      entry.size = Number(field('GNU.sparse.realsize') ?? field('GNU.sparse.size') ?? entry.size);
      name = field('GNU.sparse.name') ?? name;
      checkMap(entry.map, entry.size, entry.packed);
    }
    entry.name = name;
    if (type === '5' || type === 'D' || type === '0' && name.endsWith('/')) entry.kind = 'folder';
    // a hard link names its file from the top of the archive.
    else if (type === '1' || type === '2') Object.assign(entry, { kind: 'link', link: type === '1' ? link.replace(/^(\.?\/)*/, '/') : link, size: undefined });
    else if ('346'.includes(type)) entry.kind = 'device';
    else if (type === 'M') entry.closed = 'It began in another part of the archive.';
    own = new Map();
    pieces = [];
    longName = longLink = undefined;
    // the name of the whole tape is no file.
    if (type !== 'V') yield entry;
    at = next;
    end = entry.at + entry.packed;
  }
}

// decimal numbers in lines in front of the data. the first one says how many pairs follow.
function readMap(source: ByteSource, start: number): [number, number[]] {
  const numbers: number[] = [];
  let line = '';
  for (let at = start; ;) {
    const block = bytesOf(source, at, 512);
    at += 512;
    for (const byte of block) {
      if (byte !== 10) {
        line += String.fromCharCode(byte);
        check(line.length < 20, broken);
        continue;
      }
      check(/^\d+$/.test(line), broken);
      numbers.push(Number(line));
      line = '';
      if (numbers.length > numbers[0] * 2) return [at, numbers.slice(1)];
    }
  }
}

const zeros = new Uint8Array(1 << 18);

export function tarContent(source: ByteSource, { at, size = 0, packed, map }: TarEntry): Content {
  if (!map) return storedContent(part(source, at, size));
  return {
    size,
    packed,
    *unpack(): Chunks {
      let from = at;
      let done = 0;
      for (const [place, length] of [...pairs(map), [size, 0]]) {
        for (; done < place; done += Math.min(zeros.length, place - done)) yield zeros.subarray(0, Math.min(zeros.length, place - done));
        yield* chunksOf(source, from, length);
        from += length;
        done += length;
      }
    },
  };
}

function* pairs(map: number[]) {
  for (let i = 0; i < map.length; i += 2) yield [map[i], map[i + 1]];
}

export const tar: Format = {
  id: 'tar',
  name: 'Tar',
  endings: ['.tar', '.tar.gz', '.tar.xz', '.tar.zst', '.tar.bz2', '.ova'],
  streams: true,
  matches: isHeader,
  open: (source) => ({ *members() { this.end = yield* tarMembers(source); }, open: (entry: TarEntry) => tarContent(source, entry) }),
};
