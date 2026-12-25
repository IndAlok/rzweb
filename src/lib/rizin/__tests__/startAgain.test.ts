import { resolve } from 'node:path';
import { afterEach, expect, it, onTestFinished } from 'vitest';
import { plainSignature } from '../../../../mcp/src/analysisInspection';
import { startFrom, type Opening, type OwnWork } from '../../../../mcp/src/ownWork';
import type { RawTarget } from '../../../../mcp/src/target';
import { createContext, deleteContext, forkContext, getContext, getRevision, listContexts, readLog } from '../contextStore';
import { readProject } from '../projectBundle';
import type { RizinSession } from '../rizinSession';
import { fixture, fixtures, parity, reference, startSession, withEngine } from './engine';

afterEach(async () => {
  for (const { id } of await listContexts()) await deleteContext(id);
});

async function open(contextId: string) {
  const session = await startSession();
  onTestFinished(() => session.close());
  const { name, target } = (await getContext(contextId))!;
  await session.open({ name, data: bytes(name), target }, { contextId, enableCache: false, deferAnalysis: true, analysisDepth: target ? 0 : 2 });
  return session;
}
const firmware = Uint8Array.from({ length: 256 }, (_, i) => i);
const bytes = (name: string) => name === 'fw.bin' ? firmware : fixture('debug-pie');

// a new project of the same file, opened in another way.
async function again(session: RizinSession, name: string, opening: Opening, bookmark = session.getCurrentAddress()) {
  const { files: listed, work } = session.ownWork([{ address: bookmark, name: 'here' }]);
  return createContext({ name, data: bytes(name), loadBase: opening.base ?? undefined, target: opening.target, ...startFrom(listed, work, opening) });
}

const base = 0x500000n;
// debug names carry a prefix, and the release keeps them at the file's own base.
const settled = (report: string, names: Record<string, string> = {}) => (JSON.parse(report) as { offset: number; size: number; nbbs: number; name: string }[])
  .map(({ offset, size, nbbs, name }) => [offset, size, nbbs, names[offset] ?? name.replace(/^(?:dbg|sym)\./, '')]);

parity('moves a file with its notes and names to another base, like native opens it there', async () => {
  const first = await open((await createContext({ name: 'debug-pie', data: fixture('debug-pie') })).id);
  await first.startAnalysisJob();
  const at = async (name: string) => (await first.executeCommand(`s ${name};s`)).trim();
  const [sum, other, main] = [await at('dbg.sum'), await at('dbg.other'), await at('main')];
  await first.editAnnotation({ kind: 'comment', address: sum, value: 'adds up' });
  await first.editAnnotation({ kind: 'function', address: other, value: 'answer' });
  await first.editFunction(other, { kind: 'prototype', returns: 'char', parameters: [{ name: 'key', type: 'int' }], variadic: false });
  await first.editAnnotation({ kind: 'highlight', address: main, value: 'red' });
  await first.executeCommand('s ' + main);
  const context = await again(first, 'debug-pie', { base: '0x500000' });
  await first.close();

  const moved = (address: string) => '0x' + (BigInt(address) + base).toString(16);
  expect(context.bookmarks).toEqual([{ address: Number(moved(main)), name: 'here' }]);
  const [bytes, functions] = reference(resolve(fixtures!, 'debug-pie'), ['aa;aaa', `p8 32 @ ${moved(sum)}`, 'aflj'], ['-B', '0x500000']).slice(1);
  const check = async (session: RizinSession) => {
    const run = async (command: string) => (await session.executeCommand(command)).trim();
    expect(await run('p8 32 @ ' + moved(sum))).toBe(bytes);
    expect(settled(await run('aflj'))).toEqual(settled(functions, { [Number(moved(other))]: 'answer' }));
    expect(await run('CC. @ ' + moved(sum))).toBe('adds up');
    expect(await run('ecHj')).toContain(String(Number(moved(main))));
    expect(plainSignature(await run('afs @ ' + moved(other)))).toBe('char answer(int key);');
  };
  let session = await open(context.id);
  await session.startAnalysisJob();
  await check(session);
  expect((await readLog(context.id))!.map(({ text }) => text)).toContain('4 notes taken over from the earlier project');
  const revision = (await getContext(context.id))!.currentRevisionId!;
  await session.editAnnotation({ kind: 'comment', address: moved(sum), value: '' });
  await session.importProject((await getRevision(revision))!.rzdb, revision);
  await check(session);
  const bundle = (await readProject(await session.exportProject()))!;
  await session.close();
  const imported = await createContext({ name: 'debug-pie', data: fixture('debug-pie'), rzdb: bundle.rzdb, loadBase: '0x500000' });
  for (const { id } of [context, (await forkContext(context.id))!, imported]) {
    session = await open(id);
    await check(session);
    await session.close();
  }
});

withEngine('moves notes of a raw file with its bytes, and keeps one whose bytes are not mapped', async () => {
  const target: RawTarget = { arch: 'x86', bits: 64, bigEndian: false, base: 0x1000 };
  const first = await open((await createContext({ name: 'fw.bin', data: firmware, target })).id);
  await first.editAnnotation({ kind: 'comment', address: '0x1010', value: 'stays below' });
  await first.editAnnotation({ kind: 'comment', address: '0x1090', value: 'moves up' });
  await first.editAnnotation({ kind: 'comment', address: '0x10f0', value: 'not mapped' });
  const regions: RawTarget = { ...target, base: 0x2000, regions: [{ offset: 0, address: 0x2000, size: 0x80 }, { offset: 0x80, address: '0xffff800000001000', size: 0x40 }] };
  const context = await again(first, 'fw.bin', { target: regions }, '0x10f0');
  await first.close();
  expect(context.bookmarks).toEqual([]);
  const second = await open(context.id);
  const comments = async (session: RizinSession) => (JSON.parse(await session.executeCommand('CClj')) as { offset: number | string; name: string }[])
    .map(({ offset, name }) => ['0x' + BigInt(offset).toString(16), name]);
  await second.checkpoint();
  // json numbers of the engine are cut above 2^53, so the text is asked for.
  expect((await second.executeCommand('CC. @ 0x2010')).trim()).toBe('stays below');
  expect((await second.executeCommand('CC. @ 0xffff800000001010')).trim()).toBe('moves up');
  expect(await comments(second)).toHaveLength(2);

  // a project with all of the bytes has a place for the third one.
  const { id, bookmarks } = await again(second, 'fw.bin', { target }, '0x2010');
  await second.close();
  expect(bookmarks).toEqual([{ address: 0x1010, name: 'here' }, { address: 0x10f0, name: 'here' }]);
  const third = await open(id);
  expect(await comments(third)).toEqual([['0x1010', 'stays below'], ['0x1090', 'moves up'], ['0x10f0', 'not mapped']]);
});

withEngine('moves the bookmarks of a raw file to where the detected program shows their bytes', async () => {
  const target: RawTarget = { arch: 'x86', bits: 64, bigEndian: false, base: 0x1000 };
  const first = await open((await createContext({ name: 'debug-pie', data: fixture('debug-pie'), target })).id);
  const { id, bookmarks } = await again(first, 'debug-pie', {}, '0x2000');
  await first.close();
  expect(bookmarks).toEqual([]);
  const second = await open(id);
  await second.startAnalysisJob();
  const [mark] = (await getContext(id))!.bookmarks!;
  expect(mark.name).toBe('here');
  const bytesAt = async (address: unknown) => (await second.executeCommand('p8 16 @ ' + address)).trim();
  expect(await bytesAt(mark.address)).toBe(Buffer.from(fixture('debug-pie').subarray(0x1000, 0x1010)).toString('hex'));
});

it('a copy of a project that was never opened keeps the notes that wait for it', async () => {
  const work: OwnWork = { base: '0x0', items: [{ kind: 'comment', address: '0x10', offset: 16, value: 'waits' }] };
  const { id } = await createContext({ name: 'fw.bin', data: firmware, work });
  expect((await getContext((await forkContext(id))!.id))!.work).toEqual(work);
  // a copy of the original starts without them.
  expect((await forkContext(id, undefined, null))!.work).toBeUndefined();
});
