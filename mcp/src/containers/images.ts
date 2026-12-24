import type { ByteSource } from '../fileBytes.js';
import { bytesOf, check, damaged, lastBytes, part, sameText, viewOf, type Chunks } from './bytes.js';
import { Crc32, crc32 } from './checksums.js';
import { chunksOf, innerName, storedContent, text, verified, type Container, type Format, type Member, type Placement } from './container.js';

interface Piece extends Member {
  at: number;
  size: number;
}

const pieces = (source: ByteSource, members: Piece[], end?: number): Container => ({
  end,
  *members() { yield* members; },
  open: ({ at, size }: Piece) => storedContent(part(source, at, size)),
});

// what u-boot calls a processor.
const processors: Record<number, Omit<Placement, 'base'>> = {
  2: { arch: 'arm', bits: 32, bigEndian: false },
  3: { arch: 'x86', bits: 32, bigEndian: false },
  5: { arch: 'mips', bits: 32 },
  6: { arch: 'mips', bits: 64 },
  7: { arch: 'ppc', bits: 32, bigEndian: true },
  8: { arch: 'sysz', bits: 64, bigEndian: true },
  9: { arch: 'sh', bits: 32 },
  10: { arch: 'sparc', bits: 32, bigEndian: true },
  11: { arch: 'sparc', bits: 64, bigEndian: true },
  12: { arch: 'm68k', bits: 32, bigEndian: true },
  22: { arch: 'arm', bits: 64, bigEndian: false },
  23: { arch: 'arc', bits: 32 },
  24: { arch: 'x86', bits: 64, bigEndian: false },
  25: { arch: 'xtensa', bits: 32 },
  26: { arch: 'riscv', bits: 64, bigEndian: false },
};

export const uimage: Format = {
  id: 'uimage',
  name: 'U-Boot image',
  endings: ['uImage', '.uimg'],
  wraps: true,
  matches(head) {
    if (head.length < 64 || viewOf(head).getUint32(0) !== 0x27051956) return false;
    const copy = head.slice(0, 64);
    copy.fill(0, 4, 8);
    return crc32(copy) === viewOf(head).getUint32(4);
  },
  open(source) {
    const head = bytesOf(source, 0, 64);
    const view = viewOf(head);
    const [size, base, entry, sum] = [12, 16, 20, 24].map((at) => view.getUint32(at));
    const name = text(head.slice(32)) || 'image';
    const place = { ...processors[head[29]], base, entry };
    const data = part(source, 64, size);
    if (head[30] !== 4) {
      const expected = new Uint8Array(new Uint32Array([sum]).buffer);
      return {
        end: 64 + size,
        *members() { yield { name, size, place }; },
        open: () => ({ ...storedContent(data), unpack: () => verified(chunksOf(data), new Crc32(), expected) }),
      };
    }
    // several files: their sizes, a zero, and then one after another in steps of four bytes.
    const sizes: number[] = [];
    let at = 0;
    for (let next = viewOf(bytesOf(data, 0, 4)).getUint32(0); next; next = viewOf(bytesOf(data, at, 4)).getUint32(0)) {
      check(sizes.push(next) < 256, 'Its list of files is damaged.');
      at += 4;
    }
    at += 68;
    return pieces(source, sizes.map((size, i) => {
      const piece: Piece = { name: `${name} ${i + 1}`, at, size, place: i ? undefined : place };
      at += Math.ceil(size / 4) * 4;
      return piece;
    }), 64 + size);
  },
};

// the parts of a phone's starting image. each begins on a page of its own.
function pages(source: ByteSource, page: number, first: number, parts: [name: string, size: number, address?: number][]) {
  check(page >= 512 && page <= 1 << 20 && !(page & page - 1), 'The header of this image is damaged.');
  let at = Math.ceil(first / page) * page;
  const members: Piece[] = [];
  for (const [name, size, address] of parts) {
    if (!size) continue;
    members.push({ name, at, size, place: address ? { base: address } : undefined, closed: at + size > source.size ? 'The file ends before it.' : undefined });
    at += Math.ceil(size / page) * page;
  }
  return pieces(source, members, at);
}

export const androidBoot: Format = {
  id: 'android-boot',
  name: 'Android boot image',
  endings: ['boot.img', 'recovery.img', 'init_boot.img'],
  matches: (head) => sameText(head, 'ANDROID!'),
  open(source) {
    const view = viewOf(bytesOf(source, 0, Math.min(4096, source.size)));
    check(view.byteLength > 1660, 'The header of this image is damaged.');
    const word = (at: number) => view.getUint32(at, true);
    // on old images this is the size of a device tree.
    const version = word(40) < 5 ? word(40) : 0;
    if (version > 2) return pages(source, 4096, word(20), [['kernel', word(8)], ['ramdisk', word(12)], ['signature', version > 3 ? word(1580) : 0]]);
    return pages(source, word(36), 1, [
      ['kernel', word(8), word(12)], ['ramdisk', word(16), word(20)], ['second', word(24), word(28)],
      version ? ['recovery_dtbo', word(1632)] : ['dt', word(40)], ['dtb', version > 1 ? word(1648) : 0],
    ]);
  },
};

export const vendorBoot: Format = {
  id: 'android-vendor-boot',
  name: 'Android vendor boot image',
  endings: ['vendor_boot.img'],
  matches: (head) => sameText(head, 'VNDRBOOT'),
  open(source) {
    const view = viewOf(bytesOf(source, 0, Math.min(4096, source.size)));
    check(view.byteLength > 2128, 'The header of this image is damaged.');
    const word = (at: number) => view.getUint32(at, true);
    const four = word(8) > 3;
    return pages(source, word(12), word(2096), [
      ['vendor_ramdisk', word(24)], ['dtb', word(2100), word(2104)], ['vendor_ramdisk_table', four ? word(2112) : 0], ['bootconfig', four ? word(2124) : 0],
    ]);
  },
};

// a disk image without its empty parts. they are put back while reading.
export const sparse: Format = {
  id: 'android-sparse',
  name: 'Android sparse image',
  endings: ['.simg', 'super.img', 'system.img'],
  wraps: true,
  matches: (head) => head.length >= 28 && viewOf(head).getUint32(0, true) === 0xed26ff3a && viewOf(head).getUint16(4, true) === 1,
  open(source, { name }) {
    const broken = 'The list of blocks in this image is damaged.';
    const head = viewOf(bytesOf(source, 0, 28));
    const [headSize, chunkHead] = [head.getUint16(8, true), head.getUint16(10, true)];
    const [block, blocks, chunks] = [12, 16, 20].map((at) => head.getUint32(at, true));
    check(headSize >= 28 && chunkHead >= 12 && block && block % 4 === 0 && block <= 1 << 24, broken);
    // where each part begins, and where its bytes are or what it is filled with.
    const starts: number[] = [];
    const places: { at?: number; fill: number }[] = [];
    let size = 0;
    let at = headSize;
    for (let i = 0; i < chunks; i++) {
      const view = viewOf(bytesOf(source, at, chunkHead));
      const [kind, count, all] = [view.getUint16(0, true), view.getUint32(4, true), view.getUint32(8, true)];
      const bytes = kind === 0xcac1 ? count * block : kind === 0xcac2 || kind === 0xcac4 ? 4 : 0;
      check(kind >= 0xcac1 && kind <= 0xcac4 && all === chunkHead + bytes, broken);
      if (kind !== 0xcac4 && count) {
        starts.push(size);
        places.push(kind === 0xcac1 ? { at: at + chunkHead, fill: 0 } : { fill: kind === 0xcac2 ? viewOf(bytesOf(source, at + chunkHead, 4)).getUint32(0) : 0 });
        size += count * block;
      }
      at += all;
      check(at <= source.size, broken);
    }
    check(size === blocks * block, broken);
    const image: ByteSource = {
      size,
      read(at, target) {
        let low = 0;
        for (let high = starts.length - 1; low < high;) {
          const middle = low + high + 1 >> 1;
          if (starts[middle] <= at) low = middle;
          else high = middle - 1;
        }
        for (let done = 0; done < target.length; low++) {
          const from = at + done - starts[low];
          const piece = target.subarray(done, done + (starts[low + 1] ?? size) - starts[low] - from);
          const { at: place, fill } = places[low];
          if (place !== undefined) source.read(place + from, piece);
          else if (!fill) piece.fill(0);
          else for (let i = 0; i < piece.length; i++) piece[i] = fill >>> 24 - (from + i & 3) * 8;
          done += piece.length;
        }
      },
    };
    const member = { name: innerName(name, { '.simg': '.img' }), size };
    return {
      end: at,
      *members() { yield member; },
      open: () => ({ ...storedContent(image), packed: source.size }),
    };
  },
};

interface Loaded extends Member {
  // the bytes in the order of their addresses: where they lie, and how many.
  parts: [at: number, size: number][];
}

// parts of a program that each say where they belong. what touches makes one region.
function loaded(name: string, found: { address: number; at: number; size: number }[], more: Omit<Placement, 'base'> = {}): Loaded {
  found.sort((a, b) => a.address - b.address);
  const regions: NonNullable<Placement['regions']> = [];
  const parts: Loaded['parts'] = [];
  let size = 0;
  for (const piece of found) {
    const last = regions[regions.length - 1];
    if (last && last.address + last.size > piece.address) throw damaged('Two of its blocks belong to the same place.');
    if (last && last.address + last.size === piece.address) last.size += piece.size;
    else regions.push({ offset: size, address: piece.address, size: piece.size });
    parts.push([piece.at, piece.size]);
    size += piece.size;
  }
  return { name, size, parts, place: { ...more, base: regions[0]?.address ?? 0, regions: regions.length > 1 ? regions : undefined } };
}

const openLoaded = (source: ByteSource) => ({ parts, size }: Loaded) => ({
  size,
  *unpack(): Chunks {
    for (const [at, size] of parts) yield* chunksOf(source, at, size);
  },
});

const cortex = { arch: 'arm', bits: 16, bigEndian: false };
const boards: Record<number, [string, Omit<Placement, 'base'>]> = {
  0xe48bff56: ['RP2040', cortex], 0xe48bff57: ['RP2 absolute', {}], 0xe48bff59: ['RP2350 Arm', cortex], 0xe48bff5a: ['RP2350 RISC-V', { arch: 'riscv', bits: 32, bigEndian: false }],
  0x68ed2b88: ['SAMD21', cortex], 0x55114460: ['SAMD51', cortex], 0xada52840: ['nRF52840', cortex], 0x5ee21072: ['STM32F1', cortex], 0x57755a57: ['STM32F4', cortex],
  0xbfdd4eee: ['ESP32-S2', { arch: 'xtensa', bits: 32, bigEndian: false }], 0xc47e5767: ['ESP32-S3', { arch: 'xtensa', bits: 32, bigEndian: false }],
  0xd42ba06c: ['ESP32-C3', { arch: 'riscv', bits: 32, bigEndian: false }],
};

export const uf2: Format = {
  id: 'uf2',
  name: 'UF2 firmware',
  endings: ['.uf2'],
  wraps: true,
  matches: (head) => head.length >= 512 && viewOf(head).getUint32(0, true) === 0x0a324655 && viewOf(head).getUint32(4, true) === 0x9e5d5157,
  open(source, { name }) {
    check(source.size % 512 === 0, 'It does not end with a whole block. The file is cut off.');
    const families = new Map<number, { address: number; at: number; size: number }[]>();
    for (let at = 0; at < source.size; at += 512) {
      const view = viewOf(bytesOf(source, at, 512));
      const word = (at: number) => view.getUint32(at, true);
      check(word(0) === 0x0a324655 && word(4) === 0x9e5d5157 && word(508) === 0x0ab16f30 && word(16) <= 476, `The block at ${at.toLocaleString('en')} bytes is damaged.`);
      // files for a disk, and blocks that are not meant for the main memory.
      if (word(8) & 0x1001) continue;
      const family = word(8) & 0x2000 ? word(28) : 0;
      if (!families.has(family)) families.set(family, []);
      families.get(family)!.push({ address: word(12), at: at + 32, size: word(16) });
    }
    const plain = innerName(name, { '.uf2': '' });
    const members = Array.from(families, ([family, found]) => {
      const [board, more] = boards[family] ?? ['family 0x' + family.toString(16), {}];
      return loaded(families.size > 1 ? `${plain} (${board})` : plain + '.bin', found, more);
    });
    return { *members() { yield* members; }, open: openLoaded(source) };
  },
};

export const dfu: Format = {
  id: 'dfu',
  name: 'DFU firmware',
  endings: ['.dfu'],
  wraps: true,
  matches(head, source) {
    if (sameText(head, 'DfuSe\x01')) return true;
    const end = lastBytes(source, 16);
    return !!end && sameText(end, 'UFD\x10', 8);
  },
  open(source, { name }) {
    const broken = 'The list of parts in this file is damaged.';
    const end = lastBytes(source, 16);
    if (end && sameText(end, 'UFD\x10', 8)) {
      const sum = new Crc32();
      for (const chunk of chunksOf(source, 0, source.size - 4)) sum.update(chunk);
      check(~viewOf(sum.digest()).getUint32(0, true) === viewOf(end).getInt32(12, true), 'The checksum of this file is wrong. The file is damaged.');
    }
    const plain = innerName(name, { '.dfu': '' });
    const head = bytesOf(source, 0, Math.min(11, source.size));
    if (!sameText(head, 'DfuSe')) return pieces(source, [{ name: plain + '.bin', at: 0, size: source.size - 16 }]);
    const members: Loaded[] = [];
    let at = 11;
    for (let i = 0; i < head[10]; i++) {
      const view = bytesOf(source, at, 274);
      check(sameText(view, 'Target'), broken);
      const label = viewOf(view).getUint32(7, true) ? text(view.slice(11, 266)) : '';
      const count = viewOf(view).getUint32(270, true);
      at += 274;
      const found = [];
      for (let k = 0; k < count; k++) {
        const element = viewOf(bytesOf(source, at, 8));
        const [address, size] = [element.getUint32(0, true), element.getUint32(4, true)];
        check(at + 8 + size <= source.size, broken);
        found.push({ address, at: at + 8, size });
        at += 8 + size;
      }
      const title = head[10] > 1 ? `${plain} ${view[6]}` : plain;
      if (found.length) members.push(loaded((label ? `${title} (${label})` : title) + '.bin', found, cortex));
    }
    return { *members() { yield* members; }, open: openLoaded(source) };
  },
};
