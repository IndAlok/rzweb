import type { ByteSource } from '../fileBytes.js';
import { bytesOf, check, damaged, Input, nothing, Output, reaching, sameText, seek, viewOf, type Chunks } from './bytes.js';
import { nameOf, whole, type Format, type Member } from './container.js';
import { unzlib } from './inflate.js';
import { unlz4Block } from './lz4.js';
import { unlzma } from './lzma.js';
import { unxz } from './xz.js';
import { unzstd } from './zstd.js';

const broken = 'This file system is damaged.';
const packers: Record<number, (input: Input, size: number) => Chunks> = {
  1: (input) => unzlib(input),
  *2(input) {
    const properties = input.take(13).slice();
    const size = viewOf(properties).getUint32(5, true);
    yield* unlzma(input, properties, size === 0xffffffff ? undefined : size);
  },
  4: (input) => unxz(input),
  *5(input, size) {
    const out = new Output(65535, size);
    yield* unlz4Block(input.take(input.left), out);
    yield* out.take();
  },
  6: (input) => unzstd(input),
};
const names: Record<number, string> = { 3: 'LZO' };

interface Entry extends Member {
  inode: [number, number];
}

export const squashfs: Format = {
  id: 'squashfs',
  name: 'SquashFS',
  endings: ['.squashfs', '.sqfs', '.snap', '.AppImage'],
  matches: (head) => head.length >= 96 && ['hsqs', 'sqsh', 'shsq', 'qshs'].some((magic) => sameText(head, magic)),
  open(source) {
    const head = bytesOf(source, 0, 96);
    const view = viewOf(head);
    if (!sameText(head, 'hsqs') || view.getUint16(28, true) !== 4) throw damaged('Only version 4 of SquashFS in its usual byte order is supported.');
    const long = (view: DataView, at: number) => view.getUint32(at, true) + view.getUint32(at + 4, true) * 2 ** 32;
    const blockSize = view.getUint32(12, true);
    const fragments = view.getUint32(16, true);
    const packer = view.getUint16(20, true);
    check(blockSize >= 4096 && blockSize <= 1 << 20 && !(blockSize & blockSize - 1), broken);
    const unpack = packers[packer];
    if (!unpack) throw damaged(`It was packed with ${names[packer] ?? 'method ' + packer}, which is not supported.`);

    const block = (at: number, size: number, plain: boolean, most: number) => {
      const bytes = bytesOf(source, at, size);
      if (plain) return bytes;
      const inside: ByteSource = { data: bytes, size, read: (from, target) => target.set(bytes.subarray(from, from + target.length)) };
      const unpacked = whole(unpack(new Input(inside), most));
      check(unpacked.length <= most, broken);
      return unpacked;
    };

    const kept = new Map<number, { bytes: Uint8Array; next: number }>();
    const tableBlock = (at: number) => {
      let known = kept.get(at);
      if (!known) {
        const size = viewOf(bytesOf(source, at, 2)).getUint16(0, true);
        known = { bytes: block(at + 2, size & 0x7fff, size > 0x7fff, 8192), next: at + 2 + (size & 0x7fff) };
        check(known.bytes.length, broken);
        if (kept.size > 255) kept.delete(kept.keys().next().value!);
        kept.set(at, known);
      }
      return known;
    };
    const reader = (start: number, offset: number) => {
      let { bytes, next } = tableBlock(start);
      let at = offset;
      return (size: number) => {
        const result = new Uint8Array(size);
        for (let done = 0; done < size;) {
          if (at >= bytes.length) {
            at -= bytes.length;
            ({ bytes, next } = tableBlock(next));
            continue;
          }
          const piece = bytes.subarray(at, at + size - done);
          result.set(piece, done);
          done += piece.length;
          at += piece.length;
        }
        return viewOf(result);
      };
    };

    const [inodes, folders, tails] = [long(view, 64), long(view, 72), long(view, 80)];
    const readInode = (block: number, offset: number) => {
      const read = reader(inodes + block, offset);
      const type = read(16).getUint16(0, true);
      const file = (at: number, size: number, index: number, offset: number) =>
        ({ at, size, tail: index === 0xffffffff ? undefined : { index, at: offset }, next: () => read(4).getUint32(0, true) });
      if (type === 1) {
        const view = read(16);
        return { type, folder: { block: view.getUint32(0, true), size: view.getUint16(8, true), offset: view.getUint16(10, true) } };
      }
      if (type === 8) {
        const view = read(24);
        return { type, folder: { size: view.getUint32(4, true), block: view.getUint32(8, true), offset: view.getUint16(18, true) } };
      }
      if (type === 2) {
        const view = read(16);
        return { type, file: file(view.getUint32(0, true), view.getUint32(12, true), view.getUint32(4, true), view.getUint32(8, true)) };
      }
      if (type === 9) {
        const view = read(40);
        return { type, file: file(long(view, 0), long(view, 8), view.getUint32(28, true), view.getUint32(32, true)) };
      }
      if (type === 3 || type === 10) {
        const size = read(8).getUint32(4, true);
        check(size <= 65536, broken);
        return { type, link: nameOf(new Uint8Array(read(size).buffer)) };
      }
      check(type < 15, broken);
      return { type };
    };

    function* walk(): Generator<Entry | undefined, void, void> {
      if (yield* reaching(source, folders)) yield* seek(source, folders);
      const seen = new Set<string>();
      const root = readInode(view.getUint32(34, true), view.getUint16(32, true));
      const waiting = [{ path: '', folder: root.folder }];
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        const { path, folder } = next;
        check(folder, broken);
        // the size counts three bytes that are not there. an empty folder shares the next one's place.
        let left = folder.size - 3;
        if (left <= 0) continue;
        const key = folder.block + ':' + folder.offset + ':' + path.length;
        check(!seen.has(key), broken);
        seen.add(key);
        check(path.length < 65536, broken);
        const read = reader(folders + folder.block, folder.offset);
        while (left > 0) {
          const head = read(12);
          left -= 12;
          const count = head.getUint32(0, true) + 1;
          check(count <= 256, broken);
          for (let i = 0; i < count; i++) {
            const entry = read(8);
            const size = entry.getUint16(6, true) + 1;
            const name = path + nameOf(new Uint8Array(read(size).buffer));
            left -= 8 + size;
            const place: Entry['inode'] = [head.getUint32(4, true), entry.getUint16(0, true)];
            const inode = readInode(...place);
            if (inode.folder) waiting.push({ path: name + '/', folder: inode.folder });
            else if (inode.file) yield { name, inode: place, size: inode.file.size };
            else if (inode.link !== undefined) yield { name, inode: place, size: 0, kind: 'link', link: inode.link };
            else yield { name, inode: place, size: 0, kind: 'device' };
          }
          yield;
        }
      }
    }

    let shared: { index: number; bytes: Uint8Array } | undefined;
    const tailBlock = function* (index: number): Generator<Uint8Array, Uint8Array, void> {
      if (shared?.index === index) return shared.bytes;
      check(index < fragments, broken);
      const start = long(viewOf(bytesOf(source, tails + (index >> 9) * 8, 8)), 0);
      const entry = reader(start, (index & 511) * 16)(16);
      const [at, size] = [long(entry, 0), entry.getUint32(8, true)];
      for (const _ of seek(source, at)) yield nothing;
      const bytes = block(at, size & 0xffffff, !!(size & 0x1000000), blockSize);
      shared = { index, bytes };
      return bytes;
    };

    return {
      end: long(view, 40),
      members: walk,
      open: ({ size = 0, inode }: Entry) => ({
        size,
        *unpack(): Chunks {
          const { file } = readInode(...inode);
          if (!file) return;
          const { tail } = file;
          let place = file.at;
          let left = size;
          for (let blocks = tail ? Math.floor(size / blockSize) : Math.ceil(size / blockSize); blocks > 0; blocks--) {
            const entry = file.next();
            const packed = entry & 0xffffff;
            const most = Math.min(blockSize, left);
            if (packed) for (const _ of seek(source, place)) yield nothing;
            // a block without bytes is all zeros.
            const bytes = packed ? block(place, packed, !!(entry & 0x1000000), blockSize) : new Uint8Array(most);
            check(bytes.length === most, broken);
            place += packed;
            left -= most;
            yield bytes;
          }
          if (!tail || !left) return;
          const bytes = yield* tailBlock(tail.index);
          check(tail.at + left <= bytes.length, broken);
          yield bytes.subarray(tail.at, tail.at + left);
        },
      }),
    };
  },
};
