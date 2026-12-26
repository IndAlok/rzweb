import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { parseNativeJson } from '../../../../mcp/src/nativeJson';
import { RizinInstance } from '../RizinInstance';
import type { RizinWorkerEvent } from '../rizinProtocol';
import { fixture, parity, reference, startSession, withEngine } from './engine';

type Started = Awaited<ReturnType<typeof startSession>>;

function saved(data: Uint8Array, cleanup: (done: () => void) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'rzweb-strings-'));
  cleanup(() => rmSync(dir, { recursive: true }));
  writeFileSync(join(dir, 'file'), data);
  return join(dir, 'file');
}
// what rizin said, without the mark of the page.
const listed = (session: Started) => (session.analysis!.strings as { guess?: true }[]).map(({ guess: _guess, ...row }) => row);

parity('keeps the address and the reference of a string in a raw file when the list is read again', async ({ onTestFinished }) => {
  const data = new Uint8Array(0x40);
  // push rbp; lea rdi, [0x10020]; pop rbp; ret
  data.set([0x55, 0x48, 0x8d, 0x3d, 0x18, 0, 0, 0, 0x5d, 0xc3]);
  data.set(new TextEncoder().encode('kept in rom'), 0x20);
  const target = { arch: 'x86', bits: 64, bigEndian: false, base: 0x10000 };
  const [, refs] = reference(saved(data, onTestFinished), ['af @ 0x10000', 'axtj @ 0x10020'],
    ['-n', '-a', 'x86', '-b', '64', '-m', '0x10000']);
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'rom', data, target }, { noAnalysis: true, enableCache: false });
  await session.executeCommand('af @ 0x10000');
  const first = session.listStrings({ contains: 'kept' }).items;
  expect(first).toEqual([{ addr: 0x10020, string: 'kept in rom', length: 11 }]);
  expect(session.reloadReport('strings')).toEqual({ status: 'ready', command: 'izzj' });
  expect(session.listStrings({ contains: 'kept' }).items).toEqual(first);
  const references = session.getXrefs(first[0].addr!).to;
  expect(references.map(({ from, type }) => ({ from, type }))).toEqual([{ from: 0x10001, type: 'DATA' }]);
  expect(JSON.parse(refs)).toMatchObject(references.map(({ from, type }) => ({ from, type })));
});

parity('reads shorter strings and strings in another encoding like native', async ({ onTestFinished }) => {
  // PRICE £42 in british ebcdic. rizin takes it for ibm037, where the same byte is a dollar sign.
  const price = [0xd7, 0xd9, 0xc9, 0xc3, 0xc5, 0x40, 0x5b, 0xf4, 0xf2];
  const data = Uint8Array.of(...fixture('tiny'), 0, 0, ...new TextEncoder().encode('abc'), 0, 0, ...price, 0, 0);
  const short = 'e search.str.min_length=3;izzj';
  const ebcdic = 'e search.str.min_length=3;e str.encoding=ebcdicuk;izzj';
  const expected = reference(saved(data, onTestFinished), ['izzj', short, ebcdic]).map(parseNativeJson);
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'tiny', data }, { deferAnalysis: true, enableCache: false });
  const text = () => session.listStrings({ limit: 1000 }).items.map(row => row.string);
  expect(listed(session)).toEqual(expected[0]);
  expect(text()).toContain('PRICE $42');
  expect(text()).not.toContain('abc');
  const guesses = () => session.listStrings({ limit: 1000 }).items.filter(row => row.guess).map(row => row.string);
  expect(guesses()).toContain('PRICE $42');
  const marked = async () => ((await session.readRecords('izzj')).items as { string: string; guess?: true }[]).filter(row => row.guess).map(row => row.string);
  expect(await marked()).toEqual(guesses());

  expect(session.reloadReport('strings', { minimum: 3, encoding: 'guess' }))
    .toEqual({ status: 'ready', command: short, scan: { minimum: 3, encoding: 'guess' } });
  expect(listed(session)).toEqual(expected[1]);
  expect(text()).toContain('abc');

  const scan = { minimum: 3, encoding: 'ebcdicuk' };
  expect(session.reloadReport('strings', { minimum: 3, encoding: 'ebcdicuk' })).toEqual({ status: 'ready', command: ebcdic, scan });
  expect(listed(session)).toEqual(expected[2]);
  expect(text()).toContain('PRICE £42');
  expect(guesses()).toEqual([]);
  expect(await marked()).toEqual([]);

  for (const minimum of [0, 2048, 2.5]) {
    expect(() => session.reloadReport('strings', { minimum, encoding: 'guess' })).toThrow('from 1 to 2047 characters');
  }
  expect(session.snapshotAnalysis()!.reports!.strings).toMatchObject({ scan });

  session.setWriteMode(true);
  expect(session.patchFile(data.length - 2, 'f7').ok).toBe(true);
  expect(session.snapshotAnalysis()!.reports!.strings).toMatchObject({ status: 'stale', scan });
  expect(session.reloadReport('strings')).toEqual({ status: 'ready', command: ebcdic, scan });
  expect(text()).toContain('PRICE £427');
  // the usual list of a changed file is read again on its own, with the same settings.
  await session.executeCommand('wx 90 @ main');
  expect(session.snapshotAnalysis()!.reports!.strings).toEqual({ status: 'ready', command: ebcdic, scan });

  expect(session.reloadReport('strings', { minimum: 4, encoding: 'guess' })).toEqual({ status: 'ready', command: 'izzj' });
  expect(text()).not.toContain('abc');
});

withEngine('sends the strings to the page again only when they were read again', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  const worker = Object.assign(new EventTarget(), { postMessage: () => {}, terminate: () => {} });
  const page = new RizinInstance(worker as unknown as Worker);
  const sent: boolean[] = [];
  Reflect.set(session, 'emit', (event: RizinWorkerEvent) => {
    if (event.event === 'analysisChanged') sent.push(Boolean(event.analysis?.strings));
    worker.dispatchEvent(new MessageEvent('message', { data: structuredClone(event) }));
  });
  await session.open({ name: 'tiny', data: fixture('tiny') }, { deferAnalysis: true, enableCache: false });
  expect(sent).toEqual([true]);
  const { strings } = page.analysis!;
  expect(strings).toEqual(session.analysis!.strings);
  await session.startAnalysisJob();
  expect(sent.slice(1)).toContain(false);
  expect(sent.slice(1)).not.toContain(true);
  expect(page.analysis!.strings).toBe(strings);
  // the rows of the page have a number for what only the engine side reads.
  const unlisted = ['callrefs', 'datarefs', 'codexrefs', 'dataxrefs', 'bpvars', 'spvars', 'regvars'];
  const functions = session.analysis!.functions as object[];
  expect(functions.some(row => Object.keys(row).includes('codexrefs'))).toBe(true);
  expect(page.analysis!.functions).toEqual(functions.map(row =>
    ({ ...Object.fromEntries(Object.entries(row).filter(([key]) => !unlisted.includes(key))), calls: expect.any(Number) })));
  session.reloadReport('strings', { minimum: 3, encoding: 'guess' });
  expect(page.analysis!.strings.length).toBeGreaterThan(strings.length);
  expect(page.analysis!.strings).toEqual(session.analysis!.strings);
});

withEngine('reads the headers of a changed file again on request, and says until then that they are old', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  const data = fixture('tiny');
  await session.open({ name: 'tiny', data }, { deferAnalysis: true, enableCache: false });
  const view = new DataView(data.buffer, data.byteOffset);
  const headers = Number(view.getBigUint64(0x28, true));
  const sections = () => session.analysis!.sections as { name: string; perm: string }[];
  const shown = () => sections().find(row => row.name === '.text')!.perm;
  const entry = () => (session.analysis!.info as { entries: { vaddr: number }[] }).entries[0].vaddr;
  const flags = headers + 64 * sections().findIndex(row => row.name === '.text') + 8;
  const start = entry();
  const report = () => session.analysis!.reports!.sections;
  expect([shown(), report()!.status]).toEqual(['-r-x', 'ready']);

  await session.executeCommand('CCu kept @ 0x401020');
  session.setWriteMode(true);
  expect(session.patchFile(flags, '07').ok).toBe(true);
  expect(report()).toMatchObject({ status: 'stale' });
  expect(session.reloadReport('sections')).toEqual({ status: 'ready', command: 'iSj' });
  expect(shown()).toBe('-rwx');

  await session.executeCommand('e io.va=false;wx 30 @ 0x18;e io.va=true');
  expect(report()).toMatchObject({ status: 'stale', message: 'The file changed after this report was read.' });
  expect(session.reloadReport('imports').status).toBe('ready');
  expect(report()!.status).toBe('ready');
  expect(entry()).toBe(start + 0x10);
  expect((await session.executeCommandDetailed('CC. @ 0x401020')).output).toContain('kept');
  expect(session.patchFile(flags, '06').ok).toBe(true);
}, 60000);
