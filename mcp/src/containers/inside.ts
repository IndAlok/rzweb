import type { ByteSource } from '../fileBytes.js';
import { fileHeader } from '../fileHeader.js';
import { ToolError } from '../toolError.js';
import { ar } from './ar.js';
import { bytesOf, part, sameText, seek, viewOf } from './bytes.js';
import { cab } from './cab.js';
import { headOf, storedContent, type Format, type Member, type Tools } from './container.js';
import { cpio } from './cpio.js';
import { androidBoot, sparse, uimage, vendorBoot } from './images.js';
import { iso } from './iso.js';
import { bzip2, gzip, lz4, lzma, xz, zstd } from './packed.js';
import { deb, rpm } from './packages.js';
import { sevenZip } from './sevenzip.js';
import { squashfs } from './squashfs.js';
import { tar } from './tar.js';
import { zipAt } from './zip.js';

interface Found extends Member {
  size: number;
  at: number;
}

const packers = [gzip, bzip2, xz, zstd, lz4, lzma];
// what marks a beginning, and how far behind it that stands.
const marks: [text: string, formats: Format[] | 'program' | 'zip', at?: number][] = [
  ['PK\x03\x04', 'zip'],
  ['\x7fELF', 'program'], ['MZ', 'program'], ['dex\n0', 'program'],
  ...['\xfe\xed\xfa\xce', '\xfe\xed\xfa\xcf', '\xce\xfa\xed\xfe', '\xcf\xfa\xed\xfe'].map((text): [string, 'program'] => [text, 'program']),
  ['7z\xbc\xaf\x27\x1c', [sevenZip]], ['MSCF\0\0\0\0', [cab]], ['!<arch>\n', [deb, ar]], ['\xed\xab\xee\xdb', [rpm]],
  ['070701', [cpio]], ['070702', [cpio]], ['070707', [cpio]], ['hsqs', [squashfs]], ['\x27\x05\x19\x56', [uimage]],
  ['ANDROID!', [androidBoot]], ['VNDRBOOT', [vendorBoot]], ['\x3a\xff\x26\xed', [sparse]], ['ustar', [tar], 257], ['\x01CD001', [iso], 32768],
  ['\x1f\x8b\x08', [gzip]], ['BZh', [bzip2]], ['\xfd7zXZ\0', [xz]], ['\x28\xb5\x2f\xfd', [zstd]], ['\x04\x22\x4d\x18', [lz4]], ['\x02\x21\x4c\x18', [lz4]], ['\x5d\0\0', [lzma]],
];
const longest = Math.max(...marks.map(([text]) => text.length));
const PIECE = 1 << 20;

// every place where one of these texts stands. nothing comes back for a while when there is none.
function* placesOf(source: ByteSource, texts: string[], from = 0): Generator<[at: number, text: number] | undefined, void, void> {
  // the texts by their first byte.
  const starts: number[][] = [];
  texts.forEach((text, i) => { (starts[text.charCodeAt(0)] ??= []).push(i); });
  for (let start = from; start < source.size; start += PIECE) {
    for (const _ of seek(source, start)) yield undefined;
    const bytes = bytesOf(source, start, Math.min(PIECE + longest, source.size - start));
    yield undefined;
    for (let i = 0; i < PIECE && i < bytes.length; i++) {
      const known = starts[bytes[i]];
      if (known) for (const text of known) if (sameText(bytes, texts[text], i)) yield [start + i, text];
    }
  }
}

// where a program ends by its headers.
function programEnd(source: ByteSource, head: Uint8Array) {
  const view = viewOf(head);
  if (sameText(head, 'dex\n')) return view.getUint32(32, true);
  let end = 0;
  const macho = [0xcefaedfe, 0xcffaedfe, 0xfeedface, 0xfeedfacf].indexOf(view.getUint32(0));
  if (macho >= 0) {
    const [wide, little] = [macho % 2 === 1, macho < 2];
    const [count, size] = [16, 20].map((at) => view.getUint32(at, little));
    if (count * 8 > size || size > PIECE) return 0;
    const commands = viewOf(bytesOf(source, wide ? 32 : 28, size));
    for (let i = 0, at = 0; i < count; i++) {
      const word = (place: number) => wide ? Number(commands.getBigUint64(at + 24 + place * 2, little)) : commands.getUint32(at + 24 + place, little);
      const type = commands.getUint32(at, little);
      // segments, and the symbols of an object file.
      if (type === (wide ? 25 : 1)) end = Math.max(end, word(8) + word(12));
      else if (type === 2) end = Math.max(end, commands.getUint32(at + 16, little) + commands.getUint32(at + 20, little));
      at += commands.getUint32(at + 4, little);
    }
    return end;
  }
  if (sameText(head, 'MZ')) {
    const at = view.getUint32(60, true);
    const [count, optional] = [view.getUint16(at + 6, true), view.getUint16(at + 20, true)];
    const table = viewOf(bytesOf(source, at + 24 + optional, count * 40));
    for (let i = 0; i < count; i++) end = Math.max(end, table.getUint32(i * 40 + 16, true) + table.getUint32(i * 40 + 20, true));
    const symbols = view.getUint32(at + 12, true) + view.getUint32(at + 16, true) * 18;
    if (symbols) end = Math.max(end, symbols + viewOf(bytesOf(source, symbols, 4)).getUint32(0, true));
    // a signature stands behind the last part.
    const wide = view.getUint16(at + 24, true) === 0x20b;
    if (optional >= (wide ? 152 : 136)) end = Math.max(end, view.getUint32(at + 24 + (wide ? 144 : 128), true) + view.getUint32(at + 24 + (wide ? 148 : 132), true));
    return end;
  }
  const [wide, little] = [head[4] === 2, head[5] === 1];
  const word = (table: DataView, at: number) => wide ? Number(table.getBigUint64(at, little)) : table.getUint32(at, little);
  const [programs, sections] = [word(view, wide ? 32 : 28), word(view, wide ? 40 : 32)];
  const [size, count, more, parts] = [0, 2, 4, 6].map((at) => view.getUint16((wide ? 54 : 42) + at, little));
  if (sections) end = sections + more * parts;
  const table = viewOf(bytesOf(source, programs, size * count));
  for (let i = 0; i < count; i++) end = Math.max(end, word(table, i * size + (wide ? 8 : 4)) + word(table, i * size + (wide ? 32 : 16)));
  return end;
}

function* program(source: ByteSource): Generator<undefined, [name: string, end: number] | undefined, void> {
  const head = headOf(source);
  const kind = sameText(head, 'dex\n') && head.length > 112 ? ['Android DEX'] : fileHeader(head.slice().buffer);
  const end = kind && programEnd(source, head);
  return end ? [kind.slice(0, 2).join(' '), end] : undefined;
}

// opens it to see whether it is what its first bytes say, and to find its end.
function* container(source: ByteSource, format: Format, tools: Tools): Generator<undefined, [name: string, end: number] | undefined, void> {
  if (!format.matches(headOf(source), source)) return undefined;
  const opened = format.open(source, tools);
  let count = 0;
  try {
    for (const member of opened.members()) {
      if (member && packers.includes(format)) for (const chunk of opened.open(member).unpack()) {
        count += chunk.length;
        yield;
      } else if (member) count++;
      yield;
    }
  } catch (error) {
    // what follows it can look like a damaged part of it.
    if (!(error instanceof ToolError) || !count || !opened.end) throw error;
  }
  return count ? [format.name, opened.end || source.size] : undefined;
}

function* find(source: ByteSource, tools: Tools): Generator<Found | undefined, void, void> {
  const { size } = source;
  const digits = Math.max(8, size.toString(16).length);
  const zips = new Map<number, number>();
  // the directory of a zip file stands at its end.
  let ends: ReturnType<typeof placesOf> | undefined;
  // what comes before this belongs to the one that was found last.
  let free = 0;
  for (const place of placesOf(source, marks.map(([text]) => text))) {
    if (!place) {
      yield;
      continue;
    }
    const [, kind, distance = 0] = marks[place[1]];
    const at = place[0] - distance;
    // the file is not inside of itself.
    if (at < free || !at && kind === 'program') continue;
    const rest = part(source, at, size - at);
    let found: [name: string, end: number] | undefined;
    try {
      if (kind === 'program') found = yield* program(rest);
      else if (kind === 'zip') {
        ends ??= placesOf(source, ['PK\x05\x06'], at);
        while (!zips.has(at)) {
          const { value, done } = ends.next();
          if (done) break;
          const zip = value && zipAt(source, value[0]);
          if (zip) zips.set(zip.start, zip.end - zip.start);
          else yield;
        }
        if (zips.has(at)) found = ['Zip', zips.get(at)!];
      } else for (const format of kind) if ((found ??= yield* container(rest, format, tools))) break;
    } catch (error) {
      // a few bytes that look like a beginning by chance.
      if (!(error instanceof ToolError || error instanceof RangeError)) throw error;
    }
    if (!found) continue;
    const end = Math.min(size, at + found[1]);
    // a program can hold more. what a container holds is in its own list.
    free = kind === 'program' ? at + 1 : end;
    yield { name: `0x${at.toString(16).padStart(digits, '0')} ${found[0]}`, at, size: end - at };
  }
}

// everything known that lies somewhere in a file whose own form is unknown.
export const inside: Format = {
  id: 'inside',
  name: 'Files found inside',
  endings: [],
  matches: () => false,
  open: (source, tools) => ({ members: () => find(source, tools), open: ({ at, size }: Found) => storedContent(part(source, at, size)) }),
};
