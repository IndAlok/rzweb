import { expect, it } from 'vitest';
import { fileHeader } from '../fileHeader';

it('preserves full-width ELF entry points in either byte order', () => {
  for (const little of [true, false]) {
    const data = new ArrayBuffer(64);
    const view = new DataView(data);
    view.setUint32(0, 0x7f454c46);
    view.setUint8(4, 2);
    view.setUint8(5, little ? 1 : 2);
    view.setUint16(18, 183, little);
    view.setBigUint64(24, 0xffff000000000001n, little);
    expect(fileHeader(data)).toEqual([
      'ELF',
      'AArch64',
      '64-bit',
      little ? 'little endian' : 'big endian',
      'entry 0xffff000000000001',
    ]);
    for (let n = 0; n < 64; n++) expect(fileHeader(data.slice(0, n))).toBeNull();
  }
});

it('distinguishes preferred PE base from the entry RVA and checks header bounds', () => {
  const data = new ArrayBuffer(512);
  const view = new DataView(data);
  view.setUint16(0, 0x4d5a);
  view.setUint32(60, 128, true);
  view.setUint32(128, 0x50450000);
  view.setUint16(132, 0x8664, true);
  view.setUint16(148, 240, true);
  view.setUint16(152, 0x20b, true);
  view.setBigUint64(176, 0x140000000n, true);
  view.setUint32(168, 0x1100, true);
  expect(fileHeader(data)).toEqual([
    'PE32+',
    'x86-64',
    'little endian',
    'preferred base 0x140000000',
    'entry RVA 0x1100',
  ]);
  expect(fileHeader(data.slice(0, 390))).toBeNull();
  view.setUint32(60, 0xffffffff, true);
  expect(fileHeader(data)).toBeNull();
});

it('recognizes Mach-O, Wasm and unknown files without claiming raw architecture', () => {
  const data = new ArrayBuffer(32);
  const view = new DataView(data);
  view.setUint32(0, 0xfeedfacf, true);
  view.setUint32(4, 0x100000c, true);
  expect(fileHeader(data)).toEqual(['Mach-O', 'ARM64', '64-bit', 'little endian']);
  expect(fileHeader(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0).buffer)).toEqual(['WebAssembly', 'version 1']);
  expect(fileHeader(new ArrayBuffer(1024))).toBeNull();
});
