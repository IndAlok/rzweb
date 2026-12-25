import { readFileSync } from 'node:fs';
import zlib from 'node:zlib';
import { expect, it } from 'vitest';
import { kindOf } from '../../../mcp/src/containers/kind';
import { headWords, marksOf } from '../firstBytes';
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
