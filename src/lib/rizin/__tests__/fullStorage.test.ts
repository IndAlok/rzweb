import { expect, it, onTestFinished } from 'vitest';
import { FileBytes } from '../../../../mcp/src/fileBytes';
import { decodeExtras } from '../../../../mcp/src/projectExtras';
import { getContext as getStored } from '../contextList';
import { createContext, getContext, listRevisionMeta, saveMarks } from '../contextStore';
import { keptMarks } from '../keptMarks';
import { readProject } from '../projectBundle';
import type { RizinSession } from '../rizinSession';
import { keepMarks } from '../saveMarks';
import { fixture, startSession, withEngine } from './engine';
import { fillDisk } from './fullDisk';

const main = '0x401115';
const offset = 0x1115;
const open = async (contextId: string) => {
  const session = await startSession();
  await session.open({ name: 'tiny', data: fixture('tiny') }, { enableCache: false, deferAnalysis: true, contextId });
  return session;
};
const state = async (session: RizinSession) => ({
  name: session.listFunctions({ limit: 500 }).items.find(({ addr }) => Number(addr) === Number(main))?.name,
  comment: session.readComment(main),
  flag: (await session.executeCommand('fl~added_flag')).trim().split(/\s+/).pop(),
  type: (await session.executeCommand('tsc parcel')).trim(),
  command: (await session.executeCommand('fl~typed_flag')).trim().split(/\s+/).pop(),
  byte: session.readFileSlice(offset, 1)[0],
});
const changed = {
  name: 'leak', comment: 'starts here', flag: 'added_flag', type: expect.stringContaining('weight;'), command: 'typed_flag', byte: 0x90,
};

withEngine('without room every change stays, goes along in a copy and is part of the next save', async () => {
  const { id } = await createContext({ name: 'tiny', data: fixture('tiny') });
  const session = await open(id);
  onTestFinished(() => session.close());
  await session.startAnalysisJob();
  const { head } = session.snapshot();
  const { length } = await listRevisionMeta(id);

  const disk = fillDisk();
  await session.editAnnotation({ kind: 'function', address: main, value: 'leak' });
  expect(session.snapshot()).toMatchObject({ head, pendingSave: true, saveIssue: { kind: 'quota' } });
  await session.editAnnotation({ kind: 'comment', address: main, value: 'starts here' });
  await session.flags('*', { kind: 'add', name: 'added_flag', address: main, size: 1 });
  await session.editType({ kind: 'import', source: 'struct parcel { int weight; };' });
  await session.executeCommand('f typed_flag @ 0x401116');
  session.setWriteMode(true);
  expect(session.patchFile(offset, '90').ok).toBe(true);
  expect(await state(session)).toEqual(changed);
  // an edit that rizin refuses is still taken back, and only that one.
  await expect(session.editFunction(main, { kind: 'convention', name: 'nosuch' })).rejects.toThrow('Unknown calling convention');
  expect(await state(session)).toEqual(changed);

  const query = { mode: 'records' as const, search: { domain: 'functions' as const, query: 'leak' } };
  const marks = { bookmarks: [{ address: Number(main), name: 'entry' }], notes: 'look here', searches: [{ name: 'calls', query }] };
  await keepMarks(id, { notes: { text: 'look', seen: '' } });
  await keepMarks(id, { bookmarks: marks.bookmarks });
  await keepMarks(id, { searches: marks.searches });
  expect(await keepMarks(id, { notes: { text: 'look here', seen: '' } })).toMatchObject(marks);
  expect(keptMarks(id)?.issue).toEqual({ kind: 'quota', message: 'The browser has no space for the last change to your bookmarks, saved searches and notes.' });
  expect(await getContext(id)).toMatchObject(marks);
  expect((await getStored(id))?.notes).toBeUndefined();

  const copy = (await readProject(await session.exportProject()))!;
  const image = FileBytes.of(copy.binary!);
  const { original, edits, ...workspace } = await decodeExtras(copy, image);
  expect(workspace).toMatchObject(marks);
  expect(await session.checkpoint()).toBe(false);
  expect(session.snapshot().saveIssue?.kind).toBe('quota');
  expect(await listRevisionMeta(id)).toHaveLength(length);

  disk.full = false;
  expect(await session.checkpoint()).toBe(true);
  expect(session.snapshot()).toMatchObject({ pendingSave: false, saveIssue: null, changedAnalysis: false });
  await keepMarks(id);
  expect(keptMarks(id)).toBeUndefined();
  expect(await getStored(id)).toMatchObject(marks);
  await session.close();

  const twin = await createContext({ ...workspace, name: 'twin', data: original!.whole(), image, editHistory: edits, rzdb: copy.rzdb });
  for (const project of [id, twin.id]) {
    const again = await open(project);
    onTestFinished(() => again.close());
    expect(await state(again)).toEqual(changed);
    await again.close();
  }
});

withEngine('a copy of the open project takes marks along that had no room', async () => {
  const { id } = await createContext({ name: 'tiny', data: fixture('tiny') });
  const session = await open(id);
  onTestFinished(() => session.close());
  const disk = fillDisk();
  await keepMarks(id, { bookmarks: [{ address: main, name: 'entry' }], notes: { text: 'mine', seen: '' } });
  disk.full = false;
  const copy = await session.forkLive('copy');
  expect(await getStored(copy.id)).toMatchObject({ notes: 'mine', bookmarks: [{ name: 'entry' }] });
});

it('notes that another window changed meanwhile stay in both places', async () => {
  const { id } = await createContext({ name: 'noted', data: Uint8Array.of(12) });
  const disk = fillDisk();
  await keepMarks(id, { bookmarks: [{ address: 5, name: 'five' }], notes: { text: 'mine', seen: '' } });
  disk.full = false;
  await saveMarks(id, { notes: { text: 'theirs', seen: '' } });
  await expect(keepMarks(id)).rejects.toThrow('changed in another tab');
  expect(keptMarks(id)).toEqual({ changes: { notes: { text: 'mine', seen: '' } }, issue: { kind: 'conflict', message: expect.stringContaining('another tab') } });
  expect(await getStored(id)).toMatchObject({ notes: 'theirs', bookmarks: [{ name: 'five' }] });
  expect((await getContext(id))?.notes).toBe('mine');
});
