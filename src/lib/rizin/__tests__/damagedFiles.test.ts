import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { expect } from 'vitest';
import { downloaded, fixture, parity, reference, startSession, withEngine } from './engine';

type Change = (view: DataView) => void;

function changed(name: string, change: Change, length?: number) {
  const data = fixture(name).slice(0, length);
  change(new DataView(data.buffer));
  return data;
}
const cut = (name: string, length: number) => changed(name, () => undefined, length);

const all = 2n ** 64n - 1n;
// the headers of a 64-bit elf, a pe and a 64-bit mach-o file.
const programHeader = (view: DataView, index: number) => Number(view.getBigUint64(32, true)) + 56 * index;
const sectionHeader = (view: DataView, index: number) => Number(view.getBigUint64(40, true)) + 64 * index;
const peHeader = (view: DataView) => view.getUint32(0x3c, true);

function damaged(): Record<string, Uint8Array> {
  const elf = (change: Change) => changed('tiny', change);
  const size = fixture('tiny').length;
  return {
    'one byte': cut('tiny', 1),
    'magic only': cut('tiny', 4),
    'elf identity only': cut('tiny', 16),
    'elf header only': cut('tiny', 64),
    'elf cut in the program headers': cut('tiny', 200),
    'elf cut in the code': cut('tiny', 0x1030),
    'elf cut in the middle': cut('tiny', size >> 1),
    'elf cut in the section headers': cut('tiny', size - 100),
    'section headers at -1': elf(view => view.setBigUint64(40, all, true)),
    'section headers at 2^63': elf(view => view.setBigUint64(40, 2n ** 63n, true)),
    'section headers behind the end': elf(view => view.setBigUint64(40, BigInt(size) + 4096n, true)),
    'program headers at -1': elf(view => view.setBigUint64(32, all, true)),
    'too many section headers': elf(view => view.setUint16(60, 0xffff, true)),
    'too many program headers': elf(view => view.setUint16(56, 0xffff, true)),
    'names in no section': elf(view => view.setUint16(62, 0xffff, true)),
    'unknown machine': elf(view => view.setUint16(18, 0xffff, true)),
    'segment at a negative offset': elf(view => view.setBigInt64(programHeader(view, 3) + 8, -4096n, true)),
    'segment of 2^62 bytes': elf(view => view.setBigUint64(programHeader(view, 3) + 32, 2n ** 62n, true)),
    'section at -1': elf(view => view.setBigUint64(sectionHeader(view, 1) + 24, all, true)),
    'pe cut behind the dos header': cut('pe64.exe', 64),
    'pe cut in the middle': cut('pe64.exe', fixture('pe64.exe').length >> 1),
    'pe header at -1': changed('pe64.exe', view => view.setUint32(0x3c, 0xffffffff, true)),
    'too many pe sections': changed('pe64.exe', view => view.setUint16(peHeader(view) + 6, 0xffff, true)),
    'pe section of 4 gb': changed('pe64.exe', view => view.setUint32(peHeader(view) + 24 + view.getUint16(peHeader(view) + 20, true) + 16, 0xfffffff0, true)),
    'mach-o cut in the middle': cut('mac.o', fixture('mac.o').length >> 1),
    'too many mach-o commands': changed('mac.o', view => view.setUint32(16, 0xffffffff, true)),
    'mach-o command without a size': changed('mac.o', view => view.setUint32(36, 0, true)),
    'class cut in the middle': cut('answer.class', fixture('answer.class').length >> 1),
    'wasm cut in the middle': cut('constant.wasm', fixture('constant.wasm').length >> 1),
  };
}

parity('opens and analyzes cut and damaged files like native', async ({ onTestFinished }) => {
  const dir = mkdtempSync(resolve(tmpdir(), 'rzweb-damaged-'));
  onTestFinished(() => rmSync(dir, { recursive: true }));
  const session = await startSession();
  onTestFinished(() => session.close());
  const reports = ['iIj', 'iSj', 'iSSj', 'iej', 'omlj', 'e asm.arch', 'e asm.bits', 's', 'p8 32', 'aa;aflj'];
  for (const [name, data] of Object.entries(damaged())) {
    const file = resolve(dir, name.replaceAll(' ', '_'));
    writeFileSync(file, data);
    const native = reference(file, reports);
    await session.open({ name, data }, { deferAnalysis: true, enableCache: false });
    for (const [i, command] of reports.entries()) {
      // the port gives wasm functions their own extents, the release does not.
      if (name.startsWith('wasm') && command === 'aa;aflj') continue;
      const { output, truncated } = await session.executeCommandDetailed(command);
      expect(truncated).toBe(false);
      expect.soft(output.trim(), name + ': ' + command).toBe(native[i]);
    }
    expect.soft(await downloaded(session), name).toEqual(data);
  }
}, 600_000);

withEngine('says that a file ends before its sections do', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  const files = damaged();
  const told: Record<string, string | undefined> = {};
  for (const name of ['elf cut in the middle', 'elf cut in the section headers', 'pe cut in the middle', 'segment of 2^62 bytes', 'section at -1',
    'too many section headers']) {
    await session.open({ name, data: files[name] }, { deferAnalysis: true, enableCache: false });
    told[name] = session.snapshot().notices.find(({ code }) => code === 'damaged-file')?.message;
    expect((await session.describeTarget({ data: files[name] })).damage, name).toBe(told[name] ?? null);
  }
  const text = (parts: string) => `This file was cut short or its headers are damaged. Missing or incomplete: ${parts}.`;
  expect(told).toEqual({
    'elf cut in the middle': text('LOAD2, LOAD3, DYNAMIC and 4 more'),
    'elf cut in the section headers': text('section headers'),
    'pe cut in the middle': text('.eh_fram, .idata'),
    'segment of 2^62 bytes': text('LOAD1'),
    'section at -1': text('.note.gnu.property'),
    'too many section headers': text('section headers'),
  });
  for (const name of ['tiny', 'elf32', 'mac.o', 'pe64.exe', 'windows.obj', 'constant.wasm', 'raw.bin']) {
    await session.open({ name, data: fixture(name) }, { deferAnalysis: true, enableCache: false });
    expect(session.snapshot().notices.map(({ code }) => code), name).not.toContain('damaged-file');
  }
});

withEngine('opens a file whose sections do not fit into the output limit', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'tiny', data: fixture('tiny') }, { deferAnalysis: true, enableCache: false, maxOutputBytes: 1024 });
  const advice = 'Raise the limit for command output in Settings and reopen the binary.';
  expect(session.snapshotAnalysis()?.reports?.sections).toMatchObject({ status: 'unavailable', message: 'The report exceeded the output limit. ' + advice });
  const data = new Uint8Array([...fixture('tiny'), 0, ...Buffer.from('a text of some length\0'.repeat(500))]);
  await session.open({ name: 'many', data }, { deferAnalysis: true, enableCache: false, maxOutputBytes: 32768 });
  expect(session.snapshotAnalysis()?.reports?.strings).toMatchObject({
    status: 'partial', message: 'izzj is above the 32.0 KB output limit. Showing izj with narrower coverage. ' + advice });
});
