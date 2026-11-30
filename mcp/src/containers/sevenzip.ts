import type { ByteSource } from '../fileBytes.js';
import { bytesOf, check, damaged, Growth, Input, isUnpacked, nothing, part, reaches, reaching, sameText, seek, viewOf, type Chunks } from './bytes.js';
import { bunzip2 } from './bzip2.js';
import { crc32, Crc32 } from './checksums.js';
import { chunksOf, joined, nameOf, verified, type Format, type Member, type Tools } from './container.js';
import { undoBcj2, undoBranches, undoDelta, type branchFilters } from './filters.js';
import { inflate } from './inflate.js';
import { unlz4 } from './lz4.js';
import { unlzma, unlzma2 } from './lzma.js';
import { unzstd } from './zstd.js';

const broken = 'The directory of this 7z file is damaged.';
const tooLong = 'Its list of files can\'t be read. It takes more than 256 MiB.';

interface Coder {
  id: string;
  inputs: number;
  properties: Uint8Array;
}

interface Folder {
  coders: Coder[];
  bound: Map<number, number>;
  packed: Map<number, number>;
  sizes: number[];
  main: number;
  sum?: number;
}

interface Entry extends Member {
  folder?: number;
  at: number;
  sum?: number;
}

type Make = (inputs: { chunks(): Chunks; input(): Input }[], properties: Uint8Array, size: number) => Chunks;

const branch = (filter: keyof typeof branchFilters): Make => ([main], properties) =>
  undoBranches(main.chunks(), filter, properties.length > 3 ? viewOf(properties).getUint32(0, true) : 0);

const coders: Record<string, Make> = {
  '00': ([main]) => main.chunks(),
  '21': ([main], [bits], size) => unlzma2(main.input(), bits === 40 ? 0xffffffff : (2 | bits & 1) * 2 ** (11 + (bits >> 1)), size),
  '030101': ([main], properties, size) => unlzma(main.input(), properties, size),
  '03': ([main], [distance]) => undoDelta(main.chunks(), distance + 1),
  '04': branch('x86'), '05': branch('powerpc'), '06': branch('itanium'), '07': branch('arm'), '08': branch('thumb'), '09': branch('sparc'), '0a': branch('arm64'),
  '03030103': branch('x86'), '03030205': branch('powerpc'), '03030401': branch('itanium'),
  '03030501': branch('arm'), '03030701': branch('thumb'), '03030805': branch('sparc'),
  '0303011b': ([main, calls, jumps, coder], _, size) => undoBcj2(main.input(), calls.input(), jumps.input(), coder.input(), size),
  '040108': ([main]) => inflate(main.input()),
  '040109': ([main]) => inflate(main.input(), { wide: true }),
  '040202': ([main]) => bunzip2(main.input()),
  '04f71101': ([main]) => unzstd(main.input()),
  '04f71104': ([main]) => unlz4(main.input()),
};
const encrypted = '06f10701';
const otherNames: Record<string, string> = { '030401': 'PPMd', '04f71102': 'Brotli', '0b': 'a filter for RISC-V' };

class Reader {
  private at = 0;
  constructor(private readonly bytes: Uint8Array) {}

  get left() {
    return this.bytes.length - this.at;
  }

  byte() {
    check(this.left, broken);
    return this.bytes[this.at++];
  }

  take(size: number) {
    check(size <= this.left, broken);
    return this.bytes.subarray(this.at, this.at += size);
  }

  number() {
    const first = this.byte();
    let value = 0;
    for (let i = 0, mask = 128; ; i++, mask >>= 1) {
      if (!(first & mask)) {
        value += (first & mask - 1) * 2 ** (8 * i);
        check(Number.isSafeInteger(value), broken);
        return value;
      }
      value += this.byte() * 2 ** (8 * i);
    }
  }

  // each counted item takes room in what follows, so a wrong count is found early.
  count(most = this.bytes.length * 8) {
    const count = this.number();
    check(count <= most, broken);
    return count;
  }

  bits(count: number) {
    const bytes = this.take(Math.ceil(count / 8));
    return Array.from({ length: count }, (_, i) => !!(bytes[i >> 3] >> 7 - (i & 7) & 1));
  }

  some(count: number) {
    return this.byte() ? new Array<boolean>(count).fill(true) : this.bits(count);
  }

  sums(count: number) {
    return this.some(count).map((known) => known ? viewOf(this.take(4)).getUint32(0, true) : undefined);
  }
}

interface Streams {
  places: [number, number][];
  folders: Folder[];
  parts: { size: number; sum?: number }[][];
}

function readFolder(reader: Reader): Folder {
  let inputs = 0;
  const found = Array.from({ length: reader.count(32) }, (): Coder => {
    const flags = reader.byte();
    const id = Array.from(reader.take(flags & 15), (byte) => byte.toString(16).padStart(2, '0')).join('');
    const [ins, outs] = flags & 16 ? [reader.count(32), reader.count(32)] : [1, 1];
    check(outs === 1 && !(flags & 128), broken);
    inputs += ins;
    return { id, inputs: ins, properties: flags & 32 ? reader.take(reader.count()).slice() : new Uint8Array(0) };
  });
  check(found.length && inputs >= found.length, broken);
  const bound = new Map(Array.from({ length: found.length - 1 }, () => [reader.count(inputs), reader.count(found.length)] as const));
  const count = inputs - bound.size;
  const packed = new Map<number, number>();
  if (count === 1) for (let i = 0; i < inputs; i++) if (!bound.has(i)) packed.set(i, 0);
  if (count > 1) for (let i = 0; i < count; i++) packed.set(reader.count(inputs), i);
  const fed = [...bound.values()];
  const main = found.findIndex((_, i) => !fed.includes(i));
  check(main >= 0 && bound.size === found.length - 1 && packed.size === count, broken);
  return { coders: found, bound, packed, sizes: [], main };
}

function readStreams(reader: Reader): Streams {
  const streams: Streams = { places: [], folders: [], parts: [] };
  const { places, folders } = streams;
  let id = reader.byte();
  if (id === 6) {
    let at = 32 + reader.number();
    const count = reader.count();
    for (id = reader.byte(); id; id = reader.byte()) {
      if (id === 9) for (let i = 0; i < count; i++) {
        const size = reader.number();
        places.push([at, size]);
        at += size;
      } else {
        check(id === 10, broken);
        reader.sums(count);
      }
    }
    id = reader.byte();
  }
  if (id === 7) {
    check(reader.byte() === 11, broken);
    const count = reader.count();
    check(!reader.byte(), broken);
    for (let i = 0; i < count; i++) folders.push(readFolder(reader));
    check(reader.byte() === 12, broken);
    for (const folder of folders) folder.sizes = folder.coders.map(() => reader.number());
    for (id = reader.byte(); id; id = reader.byte()) {
      check(id === 10, broken);
      reader.sums(count).forEach((sum, i) => { folders[i].sum = sum; });
    }
    id = reader.byte();
  }
  const sizeOf = ({ sizes, main }: Folder) => sizes[main];
  streams.parts = folders.map((folder) => [{ size: sizeOf(folder), sum: folder.sum }]);
  if (id === 8) {
    id = reader.byte();
    let counts = folders.map(() => 1);
    if (id === 13) {
      counts = folders.map(() => reader.number());
      id = reader.byte();
    }
    const sizes = counts.reduce((sum, count) => sum + Math.max(count - 1, 0), 0);
    check(sizes <= (id === 9 ? reader.left : 0), broken);
    streams.parts = folders.map((folder, i) => {
      let left = sizeOf(folder);
      return Array.from({ length: counts[i] }, (_, k) => {
        const size = k === counts[i] - 1 ? left : id === 9 ? reader.number() : 0;
        left -= size;
        check(left >= 0, broken);
        return { size, sum: counts[i] === 1 ? folder.sum : undefined };
      });
    });
    if (id === 9) id = reader.byte();
    for (; id; id = reader.byte()) {
      check(id === 10, broken);
      const open = streams.parts.flat().filter(({ sum }) => sum === undefined);
      reader.sums(open.length).forEach((sum, i) => { open[i].sum = sum; });
    }
    id = reader.byte();
  }
  check(!id, broken);
  return streams;
}

function* readFiles(reader: Reader, { parts }: Streams): Generator<Entry> {
  const count = reader.count();
  let empty: boolean[] = [];
  let files: boolean[] = [];
  let names: string[] = [];
  let attributes: (number | undefined)[] = [];
  for (let id = reader.byte(); id; id = reader.byte()) {
    const own = new Reader(reader.take(reader.count()));
    if (id === 14) empty = own.bits(count);
    else if (id === 15) files = own.bits(empty.filter(Boolean).length);
    else if (id === 17) {
      check(!own.byte(), broken);
      names = new TextDecoder('utf-16le').decode(own.take(own.left)).split('\0');
    } else if (id === 21) {
      const known = own.some(count);
      check(!own.byte(), broken);
      attributes = known.map((yes) => yes ? viewOf(own.take(4)).getUint32(0, true) : undefined);
    }
  }
  check(names.length >= count, broken);
  let folder = 0;
  let inside = 0;
  let at = 0;
  let without = 0;
  for (let i = 0; i < count; i++) {
    const name = names[i];
    const flags = attributes[i] ?? 0;
    if (empty[i]) {
      yield { name, size: 0, at: 0, kind: files[without++] ? undefined : 'folder' };
      continue;
    }
    while (folder < parts.length && inside === parts[folder].length) {
      folder++;
      inside = at = 0;
    }
    check(folder < parts.length, broken);
    const { size, sum } = parts[folder][inside++];
    yield { name, size, sum, folder, at, kind: flags & 0x8000 && flags >>> 28 === 10 ? 'link' : undefined };
    at += size;
  }
}

function contents(source: ByteSource, { places, folders }: Streams, tools: Tools) {
  const known = new Map<number, ByteSource>();
  let first = 0;
  const starts = folders.map(({ packed }) => (first += packed.size) - packed.size);
  const stream = (index: number, number: number): Chunks => {
    const folder = folders[index];
    const { id, inputs, properties } = folder.coders[number];
    const before = folder.coders.slice(0, number).reduce((sum, { inputs }) => sum + inputs, 0);
    const from = Array.from({ length: inputs }, (_, i) => {
      const feeder = folder.bound.get(before + i);
      if (feeder !== undefined) {
        const chunks = () => stream(index, feeder);
        return { chunks, input: () => new Input(tools.hold({ size: folder.sizes[feeder], unpack: chunks })) };
      }
      const [at, size] = places[starts[index] + folder.packed.get(before + i)!] ?? [];
      check(at !== undefined, broken);
      const packed = part(source, at, size);
      return { chunks: () => chunksOf(packed), input: () => new Input(packed) };
    });
    return coders[id](from, properties, folder.sizes[number]);
  };
  return {
    closed(index: number) {
      const ids = folders[index].coders.map(({ id }) => id);
      if (ids.includes(encrypted)) return 'It is encrypted.';
      const other = ids.find((id) => !coders[id]);
      return other && `It was packed with ${otherNames[other] ?? 'method ' + other}, which is not supported.`;
    },
    open(index: number) {
      const folder = folders[index];
      const size = folder.sizes[folder.main];
      const unpack = function* (): Chunks {
        for (const _ of seek(source, places[starts[index]]?.[0] ?? 0)) yield nothing;
        yield* stream(index, folder.main);
      };
      if (!known.has(index)) known.set(index, tools.hold({ size, unpack }));
      return known.get(index)!;
    },
  };
}

const none: Streams = { places: [], folders: [], parts: [] };

function directory(source: ByteSource) {
  const head = bytesOf(source, 0, 32);
  const view = viewOf(head);
  check(crc32(head.subarray(12)) === view.getUint32(8, true), broken);
  const long = (at: number) => view.getUint32(at, true) + view.getUint32(at + 4, true) * 2 ** 32;
  return { at: 32 + long(12), size: long(20), sum: view.getUint32(28, true) };
}

function readDirectory(source: ByteSource, tools: Tools): { list?: Uint8Array; streams: Streams; end: number } {
  const { at, size, sum } = directory(source);
  if (!reaches(source, at + size)) throw damaged('Its directory lies behind the end. The file is cut off, or the first part of a larger archive.');
  check(size <= 1 << 28, tooLong);
  let bytes = bytesOf(source, at, size);
  check(crc32(bytes) === sum, broken);
  for (let depth = 0; bytes.length; depth++) {
    const reader = new Reader(bytes);
    const id = reader.byte();
    if (id === 1) {
      let next = reader.byte();
      if (next === 2) {
        for (let kind = reader.byte(); kind; kind = reader.byte()) reader.take(reader.count());
        next = reader.byte();
      }
      check(next !== 3, broken);
      const streams = next === 4 ? readStreams(reader) : none;
      if (next === 4) next = reader.byte();
      return { list: next === 5 ? reader.take(reader.left) : undefined, streams, end: at + size };
    }
    check(id === 23 && depth < 4, broken);
    const streams = readStreams(reader);
    check(streams.folders.length === 1, broken);
    // the directory stands right before this. further back, a packed file would be unpacked again.
    check(!isUnpacked(source) || at + size - (streams.places[0]?.[0] ?? 0) <= 1 << 25, broken);
    const packed = contents(source, streams, tools);
    const closed = packed.closed(0);
    if (closed) throw damaged(closed === 'It is encrypted.' ? 'Its list of files is encrypted.' : 'Its list of files can\'t be read. ' + closed);
    const { sizes, main } = streams.folders[0];
    check(sizes[main] <= 1 << 28, tooLong);
    bytes = bytesOf(packed.open(0));
    const { sum } = streams.folders[0];
    check(sum === undefined || crc32(bytes) === sum, broken);
  }
  return { streams: none, end: at + size };
}

export const sevenZip: Format = {
  id: '7z',
  name: '7z',
  endings: ['.7z'],
  *ready(source) {
    const { at, size } = directory(source);
    if (yield* reaching(source, at + size)) yield* seek(source, at);
  },
  matches: (head) => sameText(head, '7z\xbc\xaf\x27\x1c'),
  open(source, tools) {
    const { list, streams, end } = readDirectory(source, tools);
    const files = contents(source, streams, tools);
    const open = ({ folder, at, size = 0, sum }: Entry) => {
      if (folder === undefined) return { size: 0, unpack: () => chunksOf(source, 0, 0) };
      const all = files.open(folder);
      const unpack = () => chunksOf(all, at, size);
      if (sum === undefined) return { size, unpack };
      return { size, unpack: () => verified(unpack(), new Crc32(), new Uint8Array(new Uint32Array([sum]).buffer)) };
    };
    return {
      end,
      *members() {
        if (!list) return;
        for (const entry of readFiles(new Reader(list), streams)) {
          entry.closed = entry.folder === undefined ? undefined : files.closed(entry.folder);
          if (entry.kind === 'link' && !entry.closed && entry.size! <= 4096) {
            try {
              entry.link = nameOf(yield* joined(open(entry).unpack()));
            } catch (error) {
              if (error instanceof Growth) throw error;
            }
          }
          yield entry;
        }
      },
      open,
    };
  },
};
