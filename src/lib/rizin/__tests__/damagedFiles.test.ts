import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { expect } from 'vitest';
import { downloaded, fixture, fixtures, parity, reference, startSession, withEngine } from './engine';

type Change = (view: DataView) => void;

function changed(name: string, change: Change, length?: number) {
  const data = fixture(name).slice(0, length);
  change(new DataView(data.buffer));
  return data;
}
const cut = (name: string, length: number) => changed(name, () => undefined, length);

const all = 2n ** 64n - 1n;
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
    // native loses the tables behind a segment claiming 2^62 bytes, so only its size differs from the undamaged file.
    if (name === 'segment of 2^62 bytes') {
      const undamaged = resolve(dir, 'undamaged');
      writeFileSync(undamaged, fixture('tiny'));
      reference(undamaged, reports).forEach((answer, i) => { if (reports[i] !== 'iSSj') native[i] = answer; });
    }
    // native drops unknown relocations, and with them a noreturn function's name.
    if (name === 'unknown machine') native[reports.indexOf('aa;aflj')] = reference(resolve(fixtures!, 'tiny'), ['aa;aflj'])[0];
    // relocations native lacks here are those of the undamaged one, read by nativeFiles.test.ts.
    if (name === 'too many mach-o commands') {
      await session.open({ name: 'mac.o', data: fixture('mac.o') }, { deferAnalysis: true, enableCache: false });
      for (const command of ['omlj', 'p8 32', 'aa;aflj']) native[reports.indexOf(command)] = (await session.executeCommandDetailed(command)).output.trim();
    }
    await session.open({ name, data }, { deferAnalysis: true, enableCache: false });
    for (const [i, command] of reports.entries()) {
      // the port gives wasm functions their own extents, unlike the release.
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

withEngine('says that a file which rizin recognizes could not be loaded', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  const data = new Uint8Array([...readFileSync(resolve('mcp/test/formats/fixture.nso')), ...Buffer.from('more bytes')]);
  await session.open({ name: 'broken.nso', data }, { deferAnalysis: true, enableCache: false });
  expect(session.snapshot().notices.map(({ message }) => message)).toEqual([expect.stringMatching(/^Rizin recognizes this file but could not load it/)]);
  const reports = session.snapshotAnalysis()?.reports;
  for (const key of ['imports', 'exports', 'sections'] as const)
    expect(reports?.[key], key).toMatchObject({ status: 'unavailable', message: expect.stringMatching(/^No program is loaded, only the bytes of the file\./) });
  expect(reports?.strings).toMatchObject({ status: 'ready' });
  expect(await downloaded(session)).toEqual(data);
});

withEngine('lists everything of a file that does not fit into the limit for terminal output', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'tiny', data: fixture('tiny') }, { deferAnalysis: true, enableCache: false, maxOutputBytes: 1024 });
  const first = session.snapshotAnalysis()!;
  expect(first.reports?.sections).toMatchObject({ status: 'ready' });
  expect(first.sections.length).toBeGreaterThan(20);
  const data = new Uint8Array([...fixture('tiny'), 0, ...Buffer.from('a text of some length\0'.repeat(500))]);
  await session.open({ name: 'many', data }, { deferAnalysis: true, enableCache: false, maxOutputBytes: 32768 });
  const { reports, strings } = (session as unknown as { analysisData: { reports: object; strings: { string: string }[] } }).analysisData;
  expect(reports).toHaveProperty('strings.status', 'ready');
  expect(session.snapshotAnalysis()?.reports?.strings).toMatchObject({ status: 'ready', command: 'izzj' });
  expect(strings.filter(({ string }) => string === 'a text of some length')).toHaveLength(500);

  const engine = session as unknown as { runSessionCommand: (command: string, options: object) => object };
  const run = engine.runSessionCommand.bind(session);
  engine.runSessionCommand = (command, options) => /^(?:izzj|aflj)$/.test(command) ? { ...run('', options), output: '[', truncated: true } : run(command, options);
  const way = (name: string) => `It is longer than the 512 MiB that the page can read at once. In the terminal, a filter such as ${name}~name finds parts of it.`;
  expect(await session.reloadReport('strings')).toMatchObject({ status: 'partial', message: 'izzj was cut. Showing izj with narrower coverage. ' + way('izz') });
  expect(await session.reloadReport('functions')).toMatchObject({ status: 'unavailable', message: 'The list was cut. ' + way('afl') });
});
