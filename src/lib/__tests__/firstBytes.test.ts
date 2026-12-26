import { readFileSync } from 'node:fs';
import zlib from 'node:zlib';
import { expect, it } from 'vitest';
import { kindOf } from '../../../mcp/src/containers/kind';
import { headWords, marksOf } from '../firstBytes';
import { formats } from '../../../mcp/src/containers/formats';
import { signatures } from '../../../mcp/src/containers/signatures';
import * as samples from '../rizin/__tests__/helpers/containerSamples';

function elf(type: number, { entry = 0, segments = [] as number[], little = true, wide = true } = {}) {
  const view = new DataView(new ArrayBuffer(512));
  view.setUint32(0, 0x7f454c46);
  view.setUint8(4, wide ? 2 : 1);
  view.setUint8(5, little ? 1 : 2);
  view.setUint16(16, type, little);
  view.setUint16(18, wide ? 62 : 8, little);
  const [table, size] = wide ? [64, 56] : [52, 32];
  if (wide) view.setBigUint64(24, BigInt(entry), little);
  else view.setUint32(24, entry, little);
  if (wide) view.setBigUint64(32, BigInt(table), little);
  else view.setUint32(28, table, little);
  view.setUint16(wide ? 54 : 42, size, little);
  view.setUint16(wide ? 56 : 44, segments.length, little);
  segments.forEach((kind, i) => view.setUint32(table + i * size, kind, little));
  return view.buffer;
}

it('tells programs from libraries', () => {
  expect(headWords(elf(3))).toEqual(['ELF', 'x86-64', '64-bit', 'shared library']);
  expect(headWords(elf(3, { entry: 0x1000, segments: [6, 3, 1] }))).toEqual(['ELF', 'x86-64', '64-bit', 'executable']);
  expect(headWords(elf(3, { entry: 0x1000, segments: [1] }))).toEqual(['ELF', 'x86-64', '64-bit', 'shared object']);
  expect(headWords(elf(2, { little: false, wide: false }))).toEqual(['ELF', 'MIPS', '32-bit', 'big endian', 'executable']);
  // the table of segments can lie behind what was read, or claim any size.
  expect(headWords(elf(3, { segments: [1, 1, 3] }).slice(0, 100))).toEqual(['ELF', 'x86-64', '64-bit', 'shared library']);
  expect(headWords(elf(0xfe00))).toEqual(['ELF', 'x86-64', '64-bit']);
  expect(headWords(new ArrayBuffer(64))).toBeNull();
});

it('names the kind of a real program and of a pe', () => {
  const self = readFileSync(process.execPath).subarray(0, 65536);
  expect(headWords(new Uint8Array(self).buffer)).toContain('executable');
  const view = new DataView(new ArrayBuffer(512));
  view.setUint16(0, 0x4d5a);
  view.setUint32(60, 128, true);
  view.setUint32(128, 0x50450000);
  view.setUint16(132, 0x8664, true);
  view.setUint16(148, 240, true);
  view.setUint16(152, 0x20b, true);
  expect(headWords(view.buffer)).toEqual(['PE32+', 'x86-64', 'executable']);
  view.setUint16(220, 1, true);
  expect(headWords(view.buffer)).toEqual(['PE32+', 'x86-64', 'driver']);
  view.setUint16(150, 0x2000, true);
  expect(headWords(view.buffer)).toEqual(['PE32+', 'x86-64', 'DLL']);
});

it('marks the signature and the bytes that say what follows', () => {
  const marks = marksOf(new Uint8Array(elf(3)).subarray(0, 96));
  const at = (kind?: string) => marks.flatMap((mark, i) => mark === kind ? [i] : []);
  expect(marks).toHaveLength(96);
  expect(at('magic')).toEqual([0, 1, 2, 3]);
  expect(at('says')).toEqual([4, 5, 16, 17, 18, 19]);
  expect(marksOf(Uint8Array.of(0x4d, 0x5a, 1, 2))).toEqual(['magic', 'magic', undefined, undefined]);
  expect(marksOf(Uint8Array.of(1, 2, 3))).toEqual([undefined, undefined, undefined]);
  expect(marksOf(new Uint8Array())).toEqual([]);
});

it('names a container as its list does', () => {
  const data = new Uint8Array(readFileSync(process.execPath).subarray(0, 5000));
  const files = { 'bin/tool': data };
  const packed = (bytes: Buffer) => new Uint8Array(bytes);
  const all: Uint8Array[] = [
    samples.cabinet(files, 'mszip'), samples.rpm(files, packed(zlib.gzipSync(data))), samples.squashfs(files, 1, bytes => packed(zlib.deflateSync(bytes))),
    samples.disc(files), samples.uimage(data), samples.androidBoot(0, { kernel: data, ramdisk: data }), samples.vendorBoot({ ramdisk: data, dtb: data }),
    ...[':10010000214601360121470136007EFE09D2190140\n', 'S11F00007C0802A6900100049421FFF07C6C1B787C8C23783C6000003863000026\n', '@8000\n31 40 00 03\nq\n'].map(line => new TextEncoder().encode(line)),
    samples.sparseImage(new Uint8Array(8192)), samples.uf2([{ address: 0x10000000, data }]), samples.lz4Frame(data), samples.lzw(data), packed(zlib.gzipSync(data)),
  ];
  const words = all.map(bytes => {
    const head = bytes.slice(0, 65536);
    expect(headWords(head.buffer)).toEqual([kindOf(head)!.name]);
    return headWords(head.buffer)![0];
  });
  expect(new Set(words).size).toBe(all.length);
  expect(marksOf(all.at(-1)!.subarray(0, 6))).toEqual(['magic', 'magic', 'magic', undefined, undefined, undefined]);
});

const letters = (text: string, at = 0) => {
  const bytes = new Uint8Array(at + 512);
  bytes.set(Array.from(text, letter => letter.charCodeAt(0)), at);
  return bytes;
};
function universal(magic: number, wide = false) {
  const view = new DataView(new ArrayBuffer(256));
  const little = magic === 0xbebafeca || magic === 0xbfbafeca;
  view.setUint32(0, magic);
  view.setUint32(4, 2, little);
  [[0x1000007, 3], [0x100000c, 0]].forEach((slice, i) => slice.forEach((word, k) => view.setUint32(8 + i * (wide ? 32 : 20) + k * 4, word, little)));
  return new Uint8Array(view.buffer);
}

it('knows every beginning that the list of files inside knows', () => {
  const beginnings: Record<string, Uint8Array[]> = {
    zip: ['PK\x03\x04', 'PK\x05\x06', 'PK\x07\x08PK'].map(magic => letters(magic)),
    '7z': [letters('7z\xbc\xaf\x27\x1c')],
    cab: [letters('MSCF')],
    deb: [letters('!<arch>\ndebian-binary')],
    ar: [letters('!<arch>\n/')],
    macho: [universal(0xcafebabe), universal(0xbebafeca), universal(0xcafebabf, true), universal(0xbfbafeca, true)],
    rpm: [letters('\xed\xab\xee\xdb')],
    cpio: ['070701', '070702', '070707', '\xc7\x71', '\x71\xc7'].map(magic => letters(magic)),
    squashfs: ['hsqs', 'sqsh', 'shsq', 'qshs'].map(magic => letters(magic)),
    uimage: [samples.uimage(new Uint8Array(64))],
    'android-boot': [letters('ANDROID!')],
    'android-vendor-boot': [letters('VNDRBOOT')],
    'android-sparse': [letters('\x3a\xff\x26\xed\x01')],
    uf2: [letters('UF2\n\x57\x51\x5d\x9e')],
    iso: [letters('CD001', 0x8001).slice(0, 0x8001 + 512)],
    ihex: [letters(':00000001FF\n')],
    srec: [letters('S9030000FC\n')],
    titxt: [letters('@8000\n31 40\nq\n')],
    gzip: [letters('\x1f\x8b\x08')],
    bzip2: [letters('BZh91')],
    xz: [letters('\xfd7zXZ\0')],
    zstd: [letters('\x28\xb5\x2f\xfd')],
    lz4: ['\x04\x22\x4d\x18', '\x02\x21\x4c\x18'].map(magic => letters(magic)),
    compress: [letters('\x1f\x9d\x90')],
    tar: [letters('ustar', 257)],
    dfu: [letters('DfuSe\x01')],
    // these have no mark. the options tell what they hold.
    lzma: [], zlib: [],
  };
  expect(Object.keys(beginnings).sort()).toEqual(formats.map(({ id }) => id).sort());
  for (const { id, name } of formats) for (const bytes of beginnings[id]) {
    expect([id, headWords(bytes.slice().buffer)?.[0]]).toEqual([id, name]);
    expect([id, marksOf(bytes.subarray(0, 96)).includes('magic')]).toEqual([id, !['iso', 'ihex', 'srec', 'titxt', 'tar'].includes(id)]);
  }
});

it('says more about programs that rizin opens by another way', () => {
  expect(headWords(universal(0xcafebabe).slice().buffer)).toEqual(['Universal Mach-O', 'x86-64', 'ARM64']);
  expect(headWords(letters('\xca\xfe\xba\xbe\0\0\0\x3d').slice().buffer)).toEqual(['Java class', 'version 61.0']);
  expect(headWords(letters('dex\n035\0').slice().buffer)).toEqual(['Android DEX', 'version 035']);
  expect(headWords(letters('cdex001\0').slice().buffer)).toEqual(['Android DEX', 'version 001']);
  expect(headWords(letters('MZ').slice().buffer)).toEqual(['DOS program']);
});

it('names other files as their row in a list does', () => {
  for (const [magic, name] of signatures) {
    const bytes = letters(magic);
    expect(headWords(bytes.slice().buffer)).toEqual([name]);
    expect(kindOf(bytes)!.name).toBe(name);
  }
});
