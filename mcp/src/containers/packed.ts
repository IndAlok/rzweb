import { bytesOf, check, Input, sameText, viewOf, type Chunks } from './bytes.js';
import { bunzip2 } from './bzip2.js';
import { crc32 } from './checksums.js';
import { innerName, nameOf, single, type Format } from './container.js';
import { inflate, unzlib } from './inflate.js';
import { lz4Size, unlz4 } from './lz4.js';
import { unlzma } from './lzma.js';
import { unlzw } from './lzw.js';
import { unxz, xzSize } from './xz.js';
import { unzstd, zstdSize } from './zstd.js';

const broken = 'Its gzip data is damaged.';

const starts = (...magic: number[]) => (head: Uint8Array) => magic.every((byte, i) => head[i] === byte);
const isGzip = starts(0x1f, 0x8b);

function gzipHeader(input: Input) {
  check(input.byte() === 0x1f && input.byte() === 0x8b && input.byte() === 8, broken);
  const flags = input.byte();
  check(flags < 32, broken);
  input.take(6);
  if (flags & 4) input.take(input.u16());
  const text = () => {
    const bytes: number[] = [];
    for (let byte = input.byte(); byte; byte = input.byte()) if (bytes.length < 4096) bytes.push(byte);
    return nameOf(Uint8Array.from(bytes));
  };
  const name = flags & 8 ? text() : '';
  if (flags & 16) text();
  if (flags & 2) input.u16();
  return name;
}

export function* gunzip(input: Input): Chunks {
  for (let more = true; more;) {
    gzipHeader(input);
    let sum = 0;
    let size = 0;
    for (const chunk of inflate(input)) {
      sum = crc32(chunk, sum);
      size += chunk.length;
      yield chunk;
    }
    check(input.u32() === sum && input.u32() === size % 2 ** 32, 'The checksum of the unpacked file is wrong. The file is damaged.');
    input.complete = input.position;
    // another part can follow. tapes and flash images are filled up with zeros.
    input.zeros();
    const next = input.some(2);
    input.back(next.length);
    more = isGzip(next);
  }
}

export const gzip: Format = {
  id: 'gzip',
  name: 'Gzip',
  endings: ['.gz', '.tgz', '.svgz'],
  streams: true,
  matches: (head) => starts(0x1f, 0x8b, 8)(head) && head[3] < 32,
  open: (source, { name }) => single(source, {
    name: gzipHeader(new Input(source)) || innerName(name, { '.tar.gz': '.tar', '.tgz': '.tar', '.svgz': '.svg', '.gz': '' }),
  }, gunzip),
};

export const bzip2: Format = {
  id: 'bzip2',
  name: 'Bzip2',
  endings: ['.bz2', '.tbz2'],
  streams: true,
  matches: (head) => sameText(head, 'BZh') && head[3] > 48 && head[3] < 58 && (head[4] === 0x31 || head[4] === 0x17),
  open: (source, { name }) => single(source, { name: innerName(name, { '.tbz2': '.tar', '.tbz': '.tar', '.bz2': '' }) }, bunzip2),
};

export const xz: Format = {
  id: 'xz',
  name: 'Xz',
  endings: ['.xz', '.txz'],
  streams: true,
  matches: starts(0xfd, 0x37, 0x7a, 0x58, 0x5a, 0),
  open: (source, { name }) => single(source, {
    name: innerName(name, { '.txz': '.tar', '.xz': '' }), size: xzSize(source),
  }, unxz),
};

export const zstd: Format = {
  id: 'zstd',
  name: 'Zstandard',
  endings: ['.zst', '.tzst'],
  streams: true,
  matches: (head) => starts(0x28, 0xb5, 0x2f, 0xfd)(head) || (head[0] & 0xf0) === 0x50 && starts(0x2a, 0x4d, 0x18)(head.subarray(1)),
  open: (source, { name }) => single(source, {
    name: innerName(name, { '.tzst': '.tar', '.zst': '', '.zstd': '' }), size: zstdSize(source),
  }, unzstd),
};

export const lz4: Format = {
  id: 'lz4',
  name: 'LZ4',
  endings: ['.lz4'],
  streams: true,
  matches: (head) => starts(4, 0x22, 0x4d, 0x18)(head) || starts(2, 0x21, 0x4c, 0x18)(head),
  open: (source, { name }) => single(source, { name: innerName(name, { '.lz4': '' }), size: lz4Size(source) }, unlz4),
};

export const compress: Format = {
  id: 'compress',
  name: 'Compress (LZW)',
  endings: ['.Z', '.taz'],
  streams: true,
  matches: (head) => starts(0x1f, 0x9d)(head) && (head[2] & 31) > 8 && (head[2] & 31) < 17,
  open: (source, { name }) => single(source, { name: innerName(name, { '.taz': '.tar', '.z': '' }) }, unlzw),
};

// it has no mark of its own, so everything in front has to make sense.
function lzmaHeader(head: Uint8Array) {
  if (head.length < 18 || head[0] > 224 || head[13]) return undefined;
  const view = viewOf(head);
  const dictionary = view.getUint32(1, true);
  const [low, high] = [view.getUint32(5, true), view.getUint32(9, true)];
  const open = low === 0xffffffff && high === 0xffffffff;
  // packers write 2^n or 2^n + 2^(n-1).
  const rest = dictionary - 2 ** (31 - Math.clz32(dictionary));
  if (dictionary < 4096 || dictionary !== 0xffffffff && rest && rest * 3 !== dictionary) return undefined;
  if (!open && (high > 63 || !low && !high)) return undefined;
  return { size: open ? undefined : high * 2 ** 32 + low };
}

export const lzma: Format = {
  id: 'lzma',
  name: 'LZMA',
  endings: ['.lzma', '.tlz'],
  streams: true,
  matches: (head) => !!lzmaHeader(head),
  open(source, { name }) {
    const properties = bytesOf(source, 0, 13).slice();
    const { size } = lzmaHeader(bytesOf(source, 0, Math.min(18, source.size)))!;
    return single(source, { name: innerName(name, { '.tlz': '.tar', '.lzma': '' }), size }, (input) => unlzma(input, properties, size), 13);
  },
};

export const zlib: Format = {
  id: 'zlib',
  name: 'Zlib',
  endings: ['.zz', '.zlib'],
  streams: true,
  // two bytes prove little, so the first block has to look right as well.
  matches: (head) => [1, 0x5e, 0x9c, 0xda].includes(head[1]) && head[0] === 0x78 && (head[2] & 6) !== 6,
  open: (source, { name }) => single(source, { name: innerName(name, { '.zz': '', '.zlib': '' }) }, unzlib),
};
