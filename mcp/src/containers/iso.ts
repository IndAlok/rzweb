import type { ByteSource } from '../fileBytes.js';
import { bytesOf, check, cutOff, part, reaches, reaching, sameText, seek, viewOf, type Chunks } from './bytes.js';
import { chunksOf, nameOf, NAMES, roomOf, storedContent, type Format, type Member } from './container.js';

const broken = 'A folder of this disc image is damaged.';
const SECTOR = 2048;
const NAME = 4096;

interface Entry extends Member {
  size: number;
  places: [number, number][];
}

interface Root {
  at: number;
  size: number;
}

interface Unix {
  name?: string;
  link?: string;
  mode?: number;
  child?: number;
  moved?: boolean;
  packed?: boolean;
}

const long = (view: DataView, at: number) => view.getUint32(at, true);

function* read(source: ByteSource, at: number, size: number): Generator<undefined, Uint8Array, void> {
  check(yield* reaching(source, at + size), cutOff);
  yield* seek(source, at);
  return bytesOf(source, at, size);
}

function* readUnix(source: ByteSource, first: Uint8Array): Generator<undefined, Unix, void> {
  const found: Unix = {};
  const links: string[] = [];
  let part = '';
  let open = false;
  let area = first;
  // continuation areas can loop.
  const areas = new Set<number>();
  for (let left = 1 << 16; ;) {
    let next: [at: number, size: number] | undefined;
    for (let at = 0; at + 4 <= area.length;) {
      const size = area[at + 2];
      if (size < 4 || at + size > area.length) break;
      const field = area.subarray(at, at + size);
      const view = viewOf(field);
      const kind = String.fromCharCode(field[0], field[1]);
      if (kind === 'NM' && size > 4 && !(field[4] & 6)) found.name = (found.name ?? '') + nameOf(field.slice(5));
      else if (kind === 'PX' && size >= 12) found.mode = long(view, 4);
      else if (kind === 'CL' && size >= 12) found.child = long(view, 4) * SECTOR;
      else if (kind === 'RE') found.moved = true;
      else if (kind === 'ZF') found.packed = true;
      else if (kind === 'CE' && size >= 28) next = [long(view, 4) * SECTOR + long(view, 12), Math.min(long(view, 20), left)];
      else if (kind === 'SL') {
        for (let i = 5; i + 2 <= size;) {
          const [flags, length] = [field[i], field[i + 1]];
          const text = flags & 2 ? '.' : flags & 4 ? '..' : flags & 8 ? '' : nameOf(field.slice(i + 2, i + 2 + length));
          part = open ? part + text : text;
          open = !!(flags & 1);
          if (!open) links.push(part);
          i += 2 + length;
        }
      }
      at += size;
    }
    if (!next?.[1] || areas.has(next[0])) break;
    areas.add(next[0]);
    left -= next[1];
    area = yield* read(source, ...next);
  }
  if (links.length) found.link = links.join('/') || '/';
  check((found.name ?? '').length <= NAME && (found.link ?? '').length <= NAME, broken);
  return found;
}

function* files(source: ByteSource, root: Root, wide: boolean, skip: number | undefined): Generator<Entry | undefined, void, void> {
  const seen = new Set([root.at]);
  const folders = [{ ...root, path: '' }];
  // full paths, which the list's name limit does not count.
  let letters = 0;
  for (const folder of folders) {
    let pending: Entry | undefined;
    for (let sector = 0; sector < folder.size; sector += SECTOR) {
      const bytes = yield* read(source, folder.at + sector, SECTOR);
      yield;
      for (let at = 0; at < SECTOR && bytes[at];) {
        const record = bytes.subarray(at, at + bytes[at]);
        const nameSize = record[32];
        check(record.length > 33 && record.length === bytes[at] && 33 + nameSize <= record.length, broken);
        at += record.length;
        // skip the entries for the folder itself and its parent.
        if (nameSize === 1 && record[33] < 2) continue;
        const view = viewOf(record);
        const flags = record[25];
        const place: [number, number] = [(long(view, 2) + record[1]) * SECTOR, long(view, 10)];
        const plain = record.slice(33, 33 + nameSize);
        let name = wide ? new TextDecoder('utf-16be').decode(plain) : nameOf(plain);
        name = name.replace(/;\d+$/, '');
        const unix = skip === undefined ? {} : yield* readUnix(source, record.slice(33 + nameSize + (nameSize + 1) % 2 + skip));
        if (!wide && !unix.name) name = name.replace(/\.$/, '');
        const path = folder.path + (unix.name ?? name);
        if (unix.moved) continue;
        if (flags & 2 || unix.child !== undefined) {
          let [from, size] = place;
          if (unix.child !== undefined) {
            from = unix.child;
            size = long(viewOf(yield* read(source, from, 34)), 10);
          }
          // a folder that contains itself would never end.
          check(!seen.has(from), 'A folder of this disc image contains itself.');
          seen.add(from);
          check((letters += roomOf(path)) <= NAMES, broken);
          folders.push({ at: from, size, path: path + '/' });
          continue;
        }
        // flag 4 marks an associated file, such as a mac resource fork.
        if (flags & 4) continue;
        const entry: Entry = pending ?? { name: path, size: 0, places: [] };
        entry.places.push(place);
        entry.size += place[1];
        pending = flags & 128 ? entry : undefined;
        if (pending) continue;
        const type = (unix.mode ?? 0) & 0xf000;
        if (unix.link !== undefined) Object.assign(entry, { kind: 'link', link: unix.link });
        else if (type && type !== 0x8000) entry.kind = 'device';
        else if (unix.packed) entry.closed = 'It was packed with zisofs, which is not supported.';
        else if (record[26] || record[27]) entry.closed = 'It lies in stripes, which is not supported.';
        yield entry;
      }
    }
  }
}

function* starters(source: ByteSource, catalog: number): Generator<Entry | undefined, void, void> {
  if (!(yield* reaching(source, catalog + SECTOR))) return;
  const bytes = yield* read(source, catalog, SECTOR);
  if (bytes[0] !== 1 || bytes[30] !== 0x55 || bytes[31] !== 0xaa) return;
  const floppies = [0, 1228800, 1474560, 2949120];
  for (let at = 32, count = 1; at + 32 <= SECTOR; at += 32) {
    const kind = bytes[at];
    if (kind !== 0x88) continue;
    const view = viewOf(bytes);
    const [media, sectors, place] = [bytes[at + 1] & 15, view.getUint16(at + 6, true), view.getUint32(at + 8, true) * SECTOR];
    const most = floppies[media] || Math.max(sectors, 1) * 512;
    const size = (yield* reaching(source, place + most)) ? most : source.size - place;
    if (media < 4 && size > 0) yield { name: `[boot]/${count++}.img`, size, places: [[place, size]] };
  }
}

export const iso: Format = {
  id: 'iso',
  name: 'ISO 9660 disc image',
  endings: ['.iso'],
  matches: (_, source) => reaches(source, 34816) && sameText(bytesOf(source, 32768, 8), 'CD001', 1),
  open(source) {
    let plain: Root | undefined;
    let joliet: Root | undefined;
    let catalog: number | undefined;
    for (let at = 32768; ; at += SECTOR) {
      const bytes = bytesOf(source, at, SECTOR);
      check(at < 1 << 17 && sameText(bytes, 'CD001', 1), 'The description of this disc image is damaged.');
      const view = viewOf(bytes);
      const root = { at: long(view, 158) * SECTOR, size: long(view, 166) };
      if (bytes[0] === 255) break;
      if (bytes[0] === 0 && sameText(bytes, 'EL TORITO SPECIFICATION', 7)) catalog = long(view, 71) * SECTOR;
      else if (bytes[0] === 1) plain ??= root;
      else if (bytes[0] === 2 && bytes[88] === 0x25 && bytes[89] === 0x2f && '@CE'.includes(String.fromCharCode(bytes[90]))) joliet ??= root;
    }
    check(plain, 'The description of this disc image is damaged.');
    const top = plain;
    const notes: string[] = [];
    const sectors = long(viewOf(bytesOf(source, 32768, SECTOR)), 80);
    if (reaches(source, 65536)) {
      for (let at = 32768; at < 65536; at += SECTOR) {
        if (!sameText(bytesOf(source, at, 6), 'NSR0', 1)) continue;
        notes.push('It also holds a UDF file system. Files that stand only there are not listed.');
        break;
      }
    }
    return {
      notes,
      end: sectors * SECTOR,
      *members() {
        const first = yield* read(source, top.at, 48);
        const skip = first[0] > 40 && sameText(first, 'SP', 34) && first[38] === 0xbe && first[39] === 0xef ? first[40] : undefined;
        yield* files(source, skip === undefined && joliet || top, skip === undefined && !!joliet, skip);
        if (catalog !== undefined) yield* starters(source, catalog);
      },
      open({ places, size }: Entry) {
        if (places.length === 1) return storedContent(part(source, places[0][0], size));
        return {
          size,
          packed: size,
          *unpack(): Chunks {
            for (const [at, size] of places) yield* chunksOf(source, at, size);
          },
        };
      },
    };
  },
};
