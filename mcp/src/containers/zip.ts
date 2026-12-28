import type { ByteSource } from '../fileBytes.js';
import { bytesOf, check, damaged, Input, isUnpacked, lastBytes, part, sameText, seek, SMALL, viewOf, wholeSize, type Chunks } from './bytes.js';
import { bunzip2 } from './bzip2.js';
import { crc32 } from './checksums.js';
import { chunksOf, dosName, nameOf, NAMES, roomOf, whole, type Container, type Format, type Member } from './container.js';
import { inflate } from './inflate.js';
import { unlzma } from './lzma.js';
import { unxz } from './xz.js';
import { unzstd } from './zstd.js';

const broken = 'The directory of this zip file is damaged.';

interface Entry extends Member {
  size: number;
  packed: number;
  method: number;
  sum: number;
  at: number;
}

const methods: Record<number, (input: Input, size: number) => Chunks> = {
  8: (input) => inflate(input),
  9: (input) => inflate(input, { wide: true }),
  12: bunzip2,
  *14(input, size) {
    input.take(2);
    const properties = input.take(input.u16()).slice();
    yield* unlzma(input, properties, size);
  },
  20: unzstd,
  93: unzstd,
  95: unxz,
};
const names: Record<number, string> = { 1: 'Shrink', 6: 'Implode', 94: 'MP3', 96: 'JPEG', 97: 'WavPack', 98: 'PPMd' };

const long = (view: DataView, at: number) => {
  const value = view.getUint32(at + 4, true) * 2 ** 32 + view.getUint32(at, true);
  check(Number.isSafeInteger(value), broken);
  return value;
};

// the directory is at the end, and up to 64 kib of comment may follow it.
function directory(source: ByteSource) {
  const { size } = source;
  // going back in a packed file unpacks it again, and there can be thousands of end marks.
  const near = (at: number) => !isUnpacked(source) || size - at <= SMALL;
  const from = Math.max(0, size - 65557);
  const tail = bytesOf(source, from);
  const view = viewOf(tail);
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail[i] !== 0x50 || !sameText(tail, 'PK\x05\x06', i)) continue;
    let end = from + i;
    let count = view.getUint16(i + 10, true);
    let length = view.getUint32(i + 12, true);
    let at = view.getUint32(i + 16, true);
    if ((count === 0xffff || length === 0xffffffff || at === 0xffffffff) && end >= 76) {
      const locator = viewOf(bytesOf(source, end - 20, 20));
      if (locator.getUint32(0, true) === 0x07064b50) {
        // the zip64 record's offset counts from the archive start, which can lie behind a program.
        const places = [long(locator, 8), end - 76];
        const place = places.find((place) => near(place) && place + 56 <= size && sameText(bytesOf(source, place, 4), 'PK\x06\x06'));
        check(place !== undefined, broken);
        const record = viewOf(bytesOf(source, place, 56));
        [count, length, at, end] = [long(record, 32), long(record, 40), long(record, 48), place];
      }
    }
    const start = end - length - at;
    // a comment can hold the same four bytes.
    if (start < 0 || !count && start || length < count * 46 || length && near(start + at) && !sameText(bytesOf(source, start + at, 4), 'PK\x01\x02')) continue;
    return { count, start, from: start + at, to: end };
  }
  return undefined;
}

function* entries(source: ByteSource, { count, start, from, to }: NonNullable<ReturnType<typeof directory>>): Generator<Entry> {
  const input = new Input(source, from, to);
  for (let i = 0; i < count; i++) {
    const head = input.take(46);
    const view = viewOf(head);
    check(view.getUint32(0, true) === 0x02014b50, broken);
    const flags = view.getUint16(8, true);
    let method = view.getUint16(10, true);
    const sum = view.getUint32(16, true);
    let packed = view.getUint32(20, true);
    let size = view.getUint32(24, true);
    const [nameSize, extraSize, commentSize] = [28, 30, 32].map((at) => view.getUint16(at, true));
    const mode = view.getUint16(40, true) & 0xf000;
    const host = head[5];
    let at = view.getUint32(42, true);
    const nameBytes = input.take(nameSize).slice();
    let name = flags & 0x800 ? nameOf(nameBytes) : dosName(nameBytes);
    const extra = input.take(extraSize);
    const fields = viewOf(extra);
    for (let j = 0; j + 4 <= extra.length;) {
      const id = fields.getUint16(j, true);
      const end = j + 4 + fields.getUint16(j + 2, true);
      j += 4;
      if (end > extra.length) break;
      if (id === 1) {
        // the zip64 extra holds only the fields that did not fit, in this order.
        const next = () => {
          check(j + 8 <= end, broken);
          return long(fields, (j += 8) - 8);
        };
        if (size === 0xffffffff) size = next();
        if (packed === 0xffffffff) packed = next();
        if (at === 0xffffffff) at = next();
      } else if (id === 0x7075 && extra[j] === 1 && crc32(nameBytes) === fields.getUint32(j + 1, true)) {
        name = nameOf(extra.slice(j + 5, end));
      } else if (id === 0x9901 && method === 99 && end - j >= 7) method = fields.getUint16(j + 5, true);
      j = end;
    }
    input.take(commentSize);
    // some dos packers write backslashes as separators.
    if (!host && !name.includes('/')) name = name.replace(/\\/g, '/');
    const entry: Entry = { name, size, packed, method, sum, at: start + at };
    if (name.endsWith('/') && !size) entry.kind = 'folder';
    else if (flags & 1) entry.closed = 'It is encrypted.';
    else if (method && !methods[method]) entry.closed = `It was packed with ${names[method] ?? 'method ' + method}, which is not supported.`;
    else if (host === 3 && mode === 0xa000) entry.kind = 'link';
    else if (entry.at + 30 + packed > from) entry.closed = 'Its place in the file is wrong.';
    yield entry;
  }
}

export function openZip(source: ByteSource, links = true): Container {
  const found = directory(source);
  if (!found) throw damaged('The directory at its end is missing. The file is cut off, or a part of a larger archive.');
  const notes: string[] = [];
  const data = (entry: Entry) => {
    const head = bytesOf(source, entry.at, 30);
    check(sameText(head, 'PK\x03\x04'), 'There is no file at the place that the directory gives.');
    const view = viewOf(head);
    return part(source, entry.at + 30 + view.getUint16(26, true) + view.getUint16(28, true), entry.packed);
  };
  function* checked(entry: Entry, chunks: Chunks): Chunks {
    let size = 0;
    let sum = 0;
    for (const chunk of chunks) {
      size += chunk.length;
      check(size <= entry.size, 'It is longer than the directory says. The file is damaged.');
      sum = crc32(chunk, sum);
      yield chunk;
    }
    check(size === entry.size && sum === entry.sum, 'The checksum of the unpacked file is wrong. The file is damaged.');
  }
  const open = (entry: Entry) => {
    const { method, size, packed } = entry;
    return {
      size,
      packed,
      stored: method || size !== packed ? undefined : data(entry),
      unpack: () => checked(entry, method ? methods[method](new Input(data(entry)), size) : chunksOf(data(entry))),
    };
  };
  return {
    notes,
    *members() {
      yield* seek(source, found.from);
      let [used, read, letters] = [0, 0, 0];
      const follow = function* (entry: Entry) {
        try {
          yield* seek(source, entry.at);
          const chunks = open(entry).unpack();
          if ((read += entry.packed) <= found.from) entry.link = nameOf(whole(chunks));
        } catch {
          // shown without its target.
        }
      };
      const later: Entry[] = [];
      for (const entry of entries(source, found)) {
        if (!links && entry.kind === 'link') continue;
        used += entry.packed + 30;
        letters += roomOf(entry.name);
        if (entry.kind === 'link' && entry.size <= 4096 && entry.packed <= 1 << 14) {
          if (isUnpacked(source)) later.push(entry);
          else yield* follow(entry);
        }
        yield entry;
      }
      // read front to back, since going back in a packed file unpacks it again.
      for (const entry of later.sort((a, b) => a.at - b.at)) {
        yield* follow(entry);
        if ((letters += roomOf(entry.link)) > NAMES) break;
        yield;
      }
      if (used > found.from) notes.push('Some of its files share the same packed bytes. Unpacked they take far more room than the archive.');
      if (found.start) notes.push(`The archive begins at ${found.start.toLocaleString('en')} bytes, behind something else.`);
    },
    reach: (entry: Entry) => seek(source, entry.at),
    open,
  };
}

export const zip: Format = {
  id: 'zip',
  name: 'Zip',
  endings: ['.zip', '.apk', '.ipa', '.jar', '.aar', '.war', '.msix', '.appx', '.nupkg', '.xpi', '.whl', '.vsix', '.docx', '.xlsx', '.epub'],
  *ready(source) {
    yield* seek(source, (yield* wholeSize(source)) - 1);
  },
  matches: (head) => sameText(head, 'PK\x03\x04') || sameText(head, 'PK\x05\x06') || sameText(head, 'PK\x07\x08PK'),
  open: (source) => openZip(source),
};

// an archive behind a program, such as a setup file, found from the end mark of its directory.
export function zipAt(source: ByteSource, at: number) {
  const end = at + 22 + viewOf(bytesOf(source, at + 20, 2)).getUint16(0, true);
  const found = end <= source.size ? directory(part(source, 0, end)) : undefined;
  return found?.count ? { start: found.start, end } : undefined;
}

export const zipBehind = (source: ByteSource) => !!lastBytes(source, 22) && !!directory(source)?.count;
