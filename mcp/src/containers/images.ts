import type { ByteSource } from '../fileBytes.js';
import { bytesOf, check, cutOff, damaged, Input, lastBytes, part, reaching, sameText, seek, sizeOf, viewOf, wholeSize, type Chunks } from './bytes.js';
import { Crc32, crc32 } from './checksums.js';
import { chunksOf, innerName, storedContent, text, verified, type Container, type Format, type Member, type Placement } from './container.js';

const PARTS = 2 ** 20;

// the last part can be damaged, nothing is read behind it.
function* behind(source: ByteSource, at: number, last: boolean, broken: string): Generator<undefined, Input, void> {
  check(yield* reaching(source, at), broken);
  if (!last) yield* seek(source, at);
  return new Input(source, at);
}

interface Piece extends Member {
  at: number;
  size: number;
}

const pieces = (source: ByteSource, members: Piece[], end?: number): Container => ({
  end,
  *members() { yield* members; },
  open: ({ at, size }: Piece) => storedContent(part(source, at, size)),
});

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
  ready: wholeSize,
  matches: (head) => sameText(head, 'ANDROID!'),
  open(source) {
    const view = viewOf(bytesOf(source, 0, Math.min(4096, source.size)));
    check(view.byteLength > 1660, 'The header of this image is damaged.');
    const word = (at: number) => view.getUint32(at, true);
    // older images have the device tree size in this field.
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
  ready: wholeSize,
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
    const parts: { from: number; to: number; at?: number; fill: number }[] = [];
    const image: ByteSource = {
      size: blocks * block,
      read(at, target) {
        let low = 0;
        for (let high = parts.length; low < high;) {
          const middle = low + high >> 1;
          if (parts[middle].to > at) high = middle;
          else low = middle + 1;
        }
        target.fill(0);
        for (let next = parts[low]; next && next.from < at + target.length; next = parts[++low]) {
          const from = Math.max(at, next.from);
          const piece = target.subarray(from - at, next.to - at);
          if (next.at !== undefined) source.read(next.at + from - next.from, piece);
          else for (let i = 0; i < piece.length; i++) piece[i] = next.fill >>> 24 - (from - next.from + i & 3) * 8;
        }
      },
    };
    const container: Container = {
      *members() {
        let size = 0;
        let input = new Input(source, headSize);
        for (let i = 0; i < chunks; i++) {
          yield;
          check(!input.done, cutOff);
          const view = viewOf(input.take(chunkHead));
          const [kind, count, all] = [view.getUint16(0, true), view.getUint32(4, true), view.getUint32(8, true)];
          const bytes = kind === 0xcac1 ? count * block : kind === 0xcac2 || kind === 0xcac4 ? 4 : 0;
          check(kind >= 0xcac1 && kind <= 0xcac4 && all === chunkHead + bytes, broken);
          const at = kind === 0xcac1 ? input.position : undefined;
          const word = bytes && at === undefined ? viewOf(input.take(4)).getUint32(0) : 0;
          if (at !== undefined) input = yield* behind(source, at + bytes, i === chunks - 1, broken);
          if (kind === 0xcac4 || !count) continue;
          const to = size + count * block;
          if (at !== undefined || word) check(parts.push({ from: size, to, at, fill: word }) <= PARTS, broken);
          size = to;
        }
        check(size === image.size, broken);
        container.end = input.position;
        yield { name: innerName(name, { '.simg': '.img' }), size };
      },
      open: () => ({ ...storedContent(image), packed: sizeOf(source) }),
    };
    return container;
  },
};

interface Loaded extends Member {
  parts: [at: number, size: number][];
}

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
    if (piece.size) parts.push([piece.at, piece.size]);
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
  open: (source, { name }) => ({
    *members() {
      const size = yield* wholeSize(source);
      check(size % 512 === 0, 'It does not end with a whole block. The file is cut off.');
      const families = new Map<number, { address: number; at: number; size: number }[]>();
      let [at, parts] = [0, 0];
      for (const chunk of chunksOf(source, 0, size)) {
        yield;
        const view = viewOf(chunk);
        for (let from = 0; from < chunk.length; from += 512, at += 512) {
          const word = (at: number) => view.getUint32(from + at, true);
          const whole = word(0) === 0x0a324655 && word(4) === 0x9e5d5157 && word(508) === 0x0ab16f30 && word(16) <= 476;
          if (!whole) throw damaged(`The block at ${at.toLocaleString('en')} bytes is damaged.`);
          // skip disk files and blocks not meant for main memory.
          if (word(8) & 0x1001) continue;
          check(++parts <= PARTS, 'It has too many blocks. The file is damaged.');
          const family = word(8) & 0x2000 ? word(28) : 0;
          if (!families.has(family)) families.set(family, []);
          families.get(family)!.push({ address: word(12), at: at + 32, size: word(16) });
        }
      }
      const plain = innerName(name, { '.uf2': '' });
      yield* Array.from(families, ([family, found]) => {
        const [board, more] = boards[family] ?? ['family 0x' + family.toString(16), {}];
        return loaded(families.size > 1 ? `${plain} (${board})` : plain + '.bin', found, more);
      });
    },
    open: openLoaded(source),
  }),
};

export const dfu: Format = {
  id: 'dfu',
  name: 'DFU firmware',
  endings: ['.dfu'],
  wraps: true,
  ready: wholeSize,
  matches(head, source) {
    if (sameText(head, 'DfuSe\x01')) return true;
    const end = lastBytes(source, 16);
    return !!end && sameText(end, 'UFD\x10', 8);
  },
  open(source, { name }) {
    const broken = 'The list of parts in this file is damaged.';
    const plain = innerName(name, { '.dfu': '' });
    const head = bytesOf(source, 0, Math.min(11, source.size));
    function* checksum(): Generator<undefined, void, void> {
      const end = lastBytes(source, 16);
      if (!end || !sameText(end, 'UFD\x10', 8) || source.size > 1 << 30) return;
      const sum = new Crc32();
      for (const chunk of chunksOf(source, 0, source.size - 4)) {
        sum.update(chunk);
        yield;
      }
      check(~viewOf(sum.digest()).getUint32(0, true) === viewOf(end).getInt32(12, true), 'The checksum of this file is wrong. The file is damaged.');
    }
    if (!sameText(head, 'DfuSe')) {
      const whole = pieces(source, [{ name: plain + '.bin', at: 0, size: source.size - 16 }]);
      return { ...whole, *members() { yield* checksum(); yield* whole.members(); } };
    }
    return {
      *members() {
        yield* checksum();
        const members: Loaded[] = [];
        let input = new Input(source, 11);
        for (let i = 0, parts = 0; i < head[10]; i++) {
          const view = input.take(274);
          check(sameText(view, 'Target'), broken);
          const label = viewOf(view).getUint32(7, true) ? text(view.slice(11, 266)) : '';
          const count = viewOf(view).getUint32(270, true);
          check((parts += count) <= PARTS, broken);
          const found = [];
          for (let k = 0; k < count; k++) {
            yield;
            check(!input.done, cutOff);
            const element = viewOf(input.take(8));
            const [address, size] = [element.getUint32(0, true), element.getUint32(4, true)];
            const at = input.position;
            found.push({ address, at, size });
            if (size) input = yield* behind(source, at + size, i === head[10] - 1 && k === count - 1, broken);
          }
          const title = head[10] > 1 ? `${plain} ${view[6]}` : plain;
          if (found.length) members.push(loaded((label ? `${title} (${label})` : title) + '.bin', found, cortex));
        }
        yield* members;
      },
      open: openLoaded(source),
    };
  },
};
