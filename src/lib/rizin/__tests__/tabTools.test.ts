import { expect, onTestFinished, vi } from 'vitest';
import { createTools } from '../../../../mcp/src/tools';
import { UnreadError } from '../../../../mcp/src/unread';
import { commitRevision, createContext, getContext, listRevisionMeta, readLog, updateContext } from '../contextStore';
import { TabStore } from '../tabTools';
import { fixture, startSession, withEngine } from './engine';

async function openTab(saved: boolean, write = true) {
  const session = await startSession();
  const data = fixture('tiny');
  const project = saved ? await createContext({ name: 'tiny', data }) : undefined;
  await session.open({ name: 'tiny', data }, { contextId: project?.id, enableCache: false, deferAnalysis: true, analysisDepth: 1 });
  const store = new TabStore(session.toolHost);
  const { engine } = store;
  const tools = createTools({
    store, engine, rights: { write, raw: true }, transport: 'local',
    files: { open: async () => { throw new Error('no files'); }, target: async () => '', save: async () => {} },
    platform: {
      about: {}, inventory: false, path: { basename: String, dirname: String, extname: String, join: (...parts) => parts.join('/'), sep: '/' },
      members: {} as never, readSaved: async () => { throw new Error('no second engine'); }, pause: async () => {}, fetch,
    },
  });
  const call = async (name: string, args: object = {}) => {
    const tool = tools.get(name)!;
    await engine.begin(tool.effect !== 'reads');
    try {
      const answer = await tool.run({ context_id: store.id, ...args }, { signal: new AbortController().signal, requestId: 1, sendNotification: async () => {} });
      const [content] = answer.content;
      const text = content.type === 'text' ? content.text : '';
      return { failed: Boolean(answer.isError), ...JSON.parse(text) };
    } finally {
      engine.end();
    }
  };
  return { session, store, call, project };
}

const names = (session: Awaited<ReturnType<typeof startSession>>) => session.analysis!.functions.map(row => (row as { name?: string }).name);

withEngine('answers tools about the project that the tab shows', async () => {
  const { session, call, project } = await openTab(true);
  expect(await call('binary_info')).toMatchObject({ failed: false, bin: { arch: 'x86' } });
  expect(await call('analysis_start', { depth: 1 })).toMatchObject({ failed: false, depth: 1, cancelled: false });
  expect(session.isAnalysisComplete).toBeTruthy();
  const { items } = await call('list_functions', { query: 'main' });
  expect(items.length).toBeGreaterThan(0);
  const main = items.find((row: { name: string }) => row.name === 'main');

  const renamed = await call('rename_function', { address: main.address, name: 'begin' });
  expect(renamed).toMatchObject({ failed: false, revision_id: (await getContext(project!.id))!.currentRevisionId });
  expect(names(session)).toContain('begin');
  expect((await readLog(project!.id))!.at(-1)).toMatchObject({ text: 'Function main renamed to begin' });

  expect((await session.executeCommand('e scr.color')).trim()).toBe('3');

  await session.editAnnotation({ kind: 'function', address: main.address, value: 'again' });
  expect((await call('list_functions', { query: 'again' })).items).toHaveLength(1);
  expect((await listRevisionMeta(project!.id)).length).toBeGreaterThan(2);
  await session.close();
});

withEngine('sets notes, tags, bookmarks and saved searches of the open project, and the page reads them again', async () => {
  const { session, call, project } = await openTab(true);
  await updateContext(project!.id, { tags: ['old'] }, { bookmarks: [{ address: 4096, name: 'start' }], searches: [
    { name: 'mains', query: { mode: 'records', search: { domain: 'functions', query: 'main', caseSensitive: false } } }] });
  const events: string[] = [];
  vi.spyOn(session as unknown as { emit(event: { event: string }): void }, 'emit').mockImplementation(({ event }) => { events.push(event); });
  expect(await call('context_update', {
    notes: 'from outside', tags: ['new'], bookmarks: [{ address: '0x1000' }, { address: '0x2000', name: 'data' }], searches: [{ name: 'elf', tool: 'search_file', arguments: { query: 'ELF', kind: 'string' } }],
  })).toMatchObject({
    failed: false, notes: 'from outside', tags: ['new'], bookmarks: [{ address: '0x2000', name: 'data' }],
    searches: [{ name: 'mains', tool: 'search_records', arguments: { domain: 'functions', query: 'main' } }, { name: 'elf', tool: 'search_file' }],
  });
  expect(events).toContain('analysisChanged');
  expect(await getContext(project!.id)).toMatchObject({ notes: 'from outside', tags: ['new'], bookmarks: [{ address: 8192, name: 'data' }] });
  await session.close();
});

withEngine('puts the core back when a change fails', async () => {
  const { session, call } = await openTab(false);
  await call('analysis_start', { depth: 1 });
  const before = names(session);
  expect(await call('context_checkpoint')).toMatchObject({ failed: true, code: 'unsupported' });
  expect(await call('context_get')).toMatchObject({ failed: false, currentRevisionId: null, revisions: [] });
  expect(await call('command', { command: 'afn other @ main' })).toMatchObject({ failed: false, revision_id: null });
  expect(names(session)).toContain('other');
  expect(names(session)).not.toEqual(before);
  await session.close();
});

withEngine('says which signatures could not be read, and the stage runs again', async ({ skip }) => {
  const { session, call } = await openTab(true);
  const { module } = session as unknown as { module: { manifest?: { later?: object }; readLater?: (digest: string, name: string) => Uint8Array } };
  onTestFinished(() => session.close());
  if (!module.manifest?.later) skip('this engine has no files that load later');
  module.readLater = (_digest, name) => {
    const error = new UnreadError('the server cannot be reached', 'Connect to the internet');
    session.laterMissing(name, error);
    throw error;
  };
  onTestFinished(() => { delete module.readLater; });
  const unread = expect.stringMatching(/^Library functions may have no names, because \d+ signature files for elf\/x86\/64 could not be read\. The server cannot be reached\. Connect to the internet, then run the analysis again\.$/);
  for (let i = 0; i < 2; i++) expect(await call('analysis_start', { depth: 2 })).toMatchObject({ failed: false, depth: 1, unread });
  expect(await call('binary_info')).not.toHaveProperty('unread');
});

withEngine('changes the bytes of a locked file and takes them back', async () => {
  for (const saved of [true, false]) {
    const { session, call } = await openTab(saved);
    const bytes = async () => (await call('read_bytes', { space: 'mapped', address: '0x401115', length: 2 })).hex;
    const before = await bytes();
    expect(await call('command', { command: 'wx 9090 @ 0x401115' })).toMatchObject({ failed: false });
    expect(await bytes()).not.toEqual(before);
    expect(session.snapshot()).toMatchObject({ writeMode: false, edits: { undo: true, redo: false } });
    session.setWriteMode(true);
    session.replayEdit('undo');
    expect(await bytes()).toEqual(before);
    await session.close();
  }
});

withEngine('goes back to a saved revision and takes a file out of the project', async () => {
  const { session, call, project } = await openTab(true);
  await call('analysis_start', { depth: 1 });
  const { head } = session.snapshot();
  await call('rename_function', { address: '0x401115', name: 'begin' });
  await call('command', { command: 'wx 9090 @ 0x401115' });
  expect(await call('context_restore_revision', { revision_id: head })).toMatchObject({ failed: false });
  expect(names(session)).not.toContain('begin');
  expect(session.snapshot().changedBytes).toBe(false);
  expect((await listRevisionMeta(project!.id)).some(({ reason }) => reason === 'restore')).toBe(true);

  const edited = (await listRevisionMeta(project!.id)).find(({ change }) => change?.includes('401115') && !change.includes('begin'))!;
  expect(await call('context_restore_revision', { revision_id: edited.id })).toMatchObject({ failed: false });
  expect(session.snapshot()).toMatchObject({ changedBytes: true, edits: { undo: true, redo: false } });

  await session.projectFiles({ add: [{ path: 'notes.txt', data: new TextEncoder().encode('a note') }] });
  expect(await call('detach_file', { path: 'notes.txt' })).toMatchObject({ failed: false, removed: { path: 'notes.txt' } });
  expect(await session.projectFiles()).toEqual([]);
  await session.close();
});

withEngine('keeps the finished steps of an analysis that fails', async () => {
  const { session, store, call } = await openTab(true);
  const save = store.engine.saveRzdb.bind(store.engine);
  let saves = 0;
  store.engine.saveRzdb = () => ++saves === 2 ? null : save();
  expect(await call('analysis_start', { depth: 3 })).toMatchObject({ failed: true, message: expect.stringContaining('The results of aa were saved.') });
  expect(names(session)).toContain('main');
  store.engine.saveRzdb = save;
  expect(await call('context_get')).toMatchObject({ failed: false, achievedDepth: 1 });
  expect(await call('analysis_start', { depth: 2 })).toMatchObject({ failed: false, depth: 2, phases: ['aaa'] });
  await session.close();
});

withEngine('refuses a change when another tab has saved the project', async () => {
  const { session, call, project } = await openTab(true);
  await call('analysis_start', { depth: 1 });
  await commitRevision(project!.id, await session.exportProject('raw') as Uint8Array, 'manual');
  const before = names(session);
  expect(await call('rename_function', { address: '0x401115', name: 'stale' })).toMatchObject({ failed: true, code: 'conflict' });
  expect(names(session)).toEqual(before);
  expect((await call('list_functions', { query: 'stale' })).items).toEqual([]);
  await session.close();
});

withEngine('keeps no bytes that a tool without the right to write has changed', async () => {
  const { session, call } = await openTab(true, false);
  const { output } = await call('command', { command: 'p8 4 @ main' });
  for (const command of ['oo+; wx 90909090 @ main', '(x; oo+; wx 90909090 @ main); .(x)', 'e io.cache=true; wx 90909090 @ main', '(y; e io.cache=true; wx 90909090 @ main); .(y)', "echo 'a\r'; oo+; wx 90909090 @ main; echo 'b'"]) {
    expect(await call('command', { command })).toMatchObject({ failed: true, code: 'not-permitted' });
    expect((await call('command', { command: 'p8 4 @ main' })).output).toBe(output);
    expect((await session.executeCommand('p8 4 @ main')).trim()).toBe(output.trim());
  }
  await session.close();
});
