import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { fileLinks } from '../../../../mcp/src/fileLinks';
import type { OpenFile } from '../../../../mcp/src/mappedPage';
import { visibleSpans } from '../../../../mcp/src/location';
import { parseNativeJson } from '../../../../mcp/src/nativeJson';
import type { RawTarget } from '../../../../mcp/src/target';
import { containers, fixture, fixtures, parity, reference, startSession, withEngine } from './engine';

type Cleanup = (done: () => void | Promise<void>) => void;

async function linksOf(cleanup: Cleanup, name: string, data: Uint8Array, target?: RawTarget) {
  const session = await startSession();
  cleanup(() => session.close());
  await session.open({ name, data, target }, { deferAnalysis: true, enableCache: false, noAnalysis: Boolean(target) });
  const { maps, files } = session.analysis!.info as { maps: { name: string; from: number; to: number }[]; files: OpenFile[] };
  await session.close();
  return { ...fileLinks(maps, files, data.length, Boolean(target)), maps };
}

// a program as a packer leaves it, without its section table.
function withoutSections(name = 'tiny') {
  const data = fixture(name);
  data.fill(0, 0x28, 0x30);
  data.fill(0, 0x3c, 0x40);
  return data;
}

// a switch program with packed code, constants and data. each block of lz4 only holds literals.
function packed() {
  const parts = [0x100, 0x40, 0x40].map((size, i) => {
    const text = Uint8Array.from({ length: size }, (_, at) => (at < 8 ? 0 : at * 7 + i));
    return Uint8Array.of(0xf0, size - 15, ...text);
  });
  const starts = parts.map((_, i) => 0x100 + parts.slice(0, i).reduce((sum, { length }) => sum + length, 0));
  const file = new Uint8Array(0x100 + parts.reduce((sum, { length }) => sum + length, 0));
  const header = new DataView(file.buffer);
  file.set(new TextEncoder().encode('NSO0'));
  parts.forEach((part, i) => {
    [starts[i], 0x1000 * i, part.length - 2].forEach((value, field) => header.setUint32(16 + 16 * i + 4 * field, value, true));
    file.set(part, starts[i]);
  });
  return file;
}

parity('links bytes and addresses that show the same byte in native', async ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), 'rzweb-links-'));
  onTestFinished(() => rmSync(dir, { recursive: true }));
  const bare = join(dir, 'bare');
  writeFileSync(bare, withoutSections());
  const files = [bare, ...['tiny', 'pe32.exe', 'pe64.exe', 'fixture.nes', 'raw.bin'].map(name => resolve(fixtures!, name)),
    resolve(containers!, 'high.elf')];
  for (const path of files) {
    const data = fixture(path);
    const { addressesOf, offsetOf, maps } = await linksOf(onTestFinished, 'file', data);
    const linked = Array.from(data.keys()).filter(at => at % 13 === 0).flatMap(offset => addressesOf(offset).map(address => ({ offset, address })));
    expect(linked.length, path).toBeGreaterThan(10);
    const [bytes, listed] = reference(path, ['p8 1 @@= ' + linked.map(({ address }) => address).join(' '), 'omlj']);
    expect(bytes.split('\n'), path).toEqual(linked.map(({ offset }) => data[offset].toString(16).padStart(2, '0')));
    expect(maps.length).toBe((parseNativeJson(listed) as unknown[]).length);
    expect(linked.map(({ address }) => offsetOf(address)), path).toEqual(linked.map(({ offset }) => offset));
  }
});

parity('reads the memory of every map like native', async ({ onTestFinished }) => {
  for (const name of ['debug-pie', 'pe64.exe', 'a64.o']) {
    const session = await startSession();
    onTestFinished(() => session.close());
    await session.open({ name, data: fixture(name) }, { deferAnalysis: true, enableCache: false });
    const spans = visibleSpans((session.analysis!.info as { maps: unknown[] }).maps).filter(({ map }) => map.perm.includes('r'));
    const places = spans.flatMap(({ start, end }) => [start, end - 8n > start ? end - 8n : start].map(at => ({ at: '0x' + at.toString(16), size: Math.min(64, Number(end - at)) })));
    const expected = reference(resolve(fixtures!, name), places.map(({ at, size }) => `p8 ${size} @ ${at}`));
    expect(places.map(({ at }) => Buffer.from(session.readMemory(at, 64)).toString('hex')), name).toEqual(expected);
    await session.close();
  }
});

withEngine('links headers and programs without sections, but no filled memory', async ({ onTestFinished }) => {
  for (const data of [fixture('tiny'), withoutSections()]) {
    const { addressesOf, offsetOf, maps } = await linksOf(onTestFinished, 'tiny', data);
    expect([addressesOf(0x40), offsetOf('0x400040')]).toEqual([['0x400040'], 0x40]);
    expect([addressesOf(0x1115), offsetOf(0x401115)]).toEqual([['0x401115'], 0x1115]);
    const filled = maps.find(({ name }) => name.startsWith('mmap.'))!;
    expect(offsetOf(filled.from)).toBeNull();
    // the section names at the end are never loaded.
    expect(addressesOf(0x34f4)).toEqual([]);
  }
  const rom = await linksOf(onTestFinished, 'fixture.nes', fixture('fixture.nes'));
  expect(rom.addressesOf(0x10)).toEqual(['0x8000', '0xc000']);
  expect([rom.offsetOf(0x8000), rom.offsetOf(0xc000)]).toEqual([0x10, 0x10]);
  // rizin copies the code of an object file to patch it.
  const object = await linksOf(onTestFinished, 'a64.o', fixture('a64.o'));
  expect([object.addressesOf(0x40), object.offsetOf(0x8000040)]).toEqual([['0x8000040'], 0x40]);
  const target = { arch: 'arm', bits: 32, bigEndian: false, base: '0x4000', regions: [
    { offset: 0, address: '0x4000', size: 128 }, { offset: 192, address: '0xffffffff80000000', size: 64 },
  ] };
  const raw = await linksOf(onTestFinished, 'raw.bin', fixture('raw.bin'), target);
  expect([raw.addressesOf(0), raw.addressesOf(128), raw.addressesOf(255)]).toEqual([['0x4000'], [], ['0xffffffff8000003f']]);
  expect([raw.offsetOf(0x407f), raw.offsetOf(0x4080), raw.offsetOf('0xffffffff80000001')]).toEqual([127, null, 193]);
  // unpacked code is in no byte of the file.
  const program = await linksOf(onTestFinished, 'packed.nso', packed());
  expect(program.maps.map(({ name, from }) => [name, from])).toEqual([['vmap.text', 0x8000000], ['vmap.ro', 0x8001000], ['vmap.data', 0x8002000]]);
  expect([program.addressesOf(0), program.addressesOf(0x102), program.offsetOf(0x8000000)]).toEqual([[], [], null]);
});

parity('links the patched data of a program without sections like its segments in native', async ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), 'rzweb-links-'));
  onTestFinished(() => rmSync(dir, { recursive: true }));
  const data = withoutSections('debug-pie');
  const path = join(dir, 'bare');
  writeFileSync(path, data);
  const { addressesOf, offsetOf, maps } = await linksOf(onTestFinished, 'bare', data);
  expect(maps.map(({ name }) => name)).toContain('vmap.LOAD3');
  const segments = (parseNativeJson(reference(path, ['iSSj'])[0]) as { name: string; paddr: number; vaddr: number; size: number }[])
    .filter(({ name }) => name.startsWith('LOAD'));
  const ends = segments.flatMap(({ paddr, vaddr, size }) => [0, size - 1].map(at => ({ offset: paddr + at, address: vaddr + at })));
  expect(ends.length).toBe(8);
  expect(ends.map(({ address }) => offsetOf(address))).toEqual(ends.map(({ offset }) => offset));
  expect(ends.map(({ offset }) => addressesOf(offset))).toEqual(ends.map(({ address }) => ['0x' + address.toString(16)]));
  expect(offsetOf(maps.find(({ name }) => name === 'vmap.reloc-targets')!.from)).toBeNull();
});

it('links what the engine reads where maps overlap, and copies of the whole file only', () => {
  const maps = [
    { from: 0x1000, to: 0x1100, name: 'fmap.LOAD0', fd: 3, delta: 0x100 },
    { from: 0x2000, to: 0x2100, name: 'vmap.LOAD1', fd: 4, delta: 0x200 },
    { from: 0x1080, to: 0x1090, name: 'fmap.LOAD2', fd: 3, delta: 0x300 },
  ];
  const files = (copied: number) => [{ fd: 3, uri: 'program', size: 0x400 }, { fd: 4, uri: 'vfile://0/patched', size: copied }];
  const { addressesOf, offsetOf } = fileLinks(maps, files(0x400), 0x400);
  expect([addressesOf(0x100), addressesOf(0x180), addressesOf(0x300)]).toEqual([['0x1000'], [], ['0x1080']]);
  expect([offsetOf(0x1000), offsetOf(0x1080), offsetOf(0x1090)]).toEqual([0x100, 0x300, 0x190]);
  expect([addressesOf(0x200), offsetOf(0x2000)]).toEqual([['0x2000'], 0x200]);
  // the copy of one program in a universal file.
  const part = fileLinks(maps, files(0x300), 0x400);
  expect([part.addressesOf(0x200), part.offsetOf(0x2000)]).toEqual([[], null]);
});
