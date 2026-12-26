import { expect } from 'vitest';
import { createContext, listRevisionMeta, readLog } from '../contextStore';
import { startTabTools } from '../tabTools';
import { fixture, startSession, withEngine } from './engine';

async function openTab() {
  const session = await startSession(), data = fixture('tiny');
  const project = await createContext({ name: 'tiny', data });
  await session.open({ name: 'tiny', data }, { contextId: project.id, enableCache: false, deferAnalysis: true, analysisDepth: 1 });
  const tools = startTabTools(session.toolHost, { aside: async () => { throw new Error('no second engine'); }, canStop: false });
  const extra = () => ({ requestId: 1, signal: new AbortController().signal });
  const dry = (name: string, args: Record<string, unknown>) => tools.change(name, args, { ...extra(), dry: true });
  const keep = (name: string, args: Record<string, unknown>, question = 'one') => session.forQuestion(question, () => tools.change(name, args, extra()));
  await tools.call('analysis_start', { depth: 1 }, extra());
  const names = () => session.analysis!.functions.map(row => (row as { name?: string }).name);
  const revisions = async () => (await listRevisionMeta(project.id)).length;
  return { session, project, tools, dry, keep, names, revisions, comment: () => session.toolHost.run('CC. @ main', 'query', 1000).output.trim() };
}

const main = '0x401115';

withEngine('tells what a change would do and keeps nothing of it', async () => {
  const { session, dry, names, revisions, comment, project } = await openTab();
  const before = { names: names(), revisions: await revisions(), state: session.snapshot(), log: await readLog(project.id), save: Array.from(session.toolHost.save()!) };
  const row = async (name: string, args: Record<string, unknown>) => (await dry(name, args)).change;
  expect(await row('rename_function', { address: main, name: 'begin' })).toEqual({ text: 'Function main renamed to begin', before: 'main', after: 'begin' });
  expect(await row('set_comment', { address: main, text: 'reads the key' })).toEqual({ text: `Comment at ${main}: reads the key`, before: '', after: 'reads the key' });
  expect(await row('set_highlight', { address: main, color: 'red' })).toEqual({ text: `Highlight at ${main}: red`, before: '', after: 'red' });
  expect(await row('edit_flag', { change: { kind: 'rename', name: 'main', next: 'begin' } })).toMatchObject({ text: 'Flag main renamed to begin', before: expect.stringMatching(/^main/), after: expect.stringMatching(/^begin/) });
  expect(await row('edit_type', { change: { kind: 'import', source: 'struct pair { int a; int b; };' } })).toMatchObject({ text: expect.stringContaining('Types imported') });
  expect(await row('edit_decode_overrides', { address: main, change: { kind: 'mark-data', bytes: 4 } })).toMatchObject({
    text: `4 bytes marked as data at ${main}`, before: expect.stringContaining('push'), after: expect.not.stringContaining('push') });
  expect(await row('edit_function_analysis', { address: main, change: { kind: 'prototype', returns: 'char', parameters: [] } })).toMatchObject({ before: expect.stringContaining('main'), after: expect.stringContaining('char') });
  expect(await row('edit_setting', { name: 'asm.bytes', value: 'true' })).toMatchObject({ before: 'false', after: 'true' });
  // neither of these runs before the person agrees.
  expect(await row('command', { command: 'wx 9090 @ ' + main })).toEqual({ text: 'Command: wx 9090 @ ' + main, before: expect.stringMatching(/^55[0-9a-f]{30}$/) });
  expect(await row('analysis_start', { depth: 2 })).toEqual({ text: 'Analysis of the program' });
  expect({ names: names(), revisions: await revisions(), state: session.snapshot(), log: await readLog(project.id), save: Array.from(session.toolHost.save()!) }).toEqual(before);
  expect(comment()).toBe('');
  await session.close();
});

withEngine('gives the answer of the tool when nothing would change', async () => {
  const { session, dry, names } = await openTab();
  expect(await dry('rename_function', { address: main, name: 'a\nb' })).toMatchObject({ answer: { isError: true } });
  expect(await dry('rename_function', { address: main, name: 'main' })).toMatchObject({ answer: { content: [{ text: expect.stringContaining('"changed": false') }] } });
  expect(await dry('rename_function', { address: main })).toMatchObject({ answer: { isError: true } });
  expect(names()).toContain('main');
  await session.close();
});

withEngine('takes the changes of a question back together', async () => {
  const { session, keep, dry, names, comment, project } = await openTab();
  const offered = () => session.snapshot().undoQuestion;
  expect(offered()).toBeUndefined();
  expect(await keep('rename_function', { address: main, name: 'a\nb' })).toMatchObject({ answer: { isError: true } });
  expect(offered()).toBeUndefined();
  expect(await keep('rename_function', { address: main, name: 'begin' })).toMatchObject({ answer: { content: [{}] }, change: { before: 'main', after: 'begin' } });
  await dry('set_comment', { address: main, text: 'not this' });
  await keep('set_comment', { address: main, text: 'reads the key' });
  await keep('command', { command: 'wx 9090 @ ' + main });
  expect(session.snapshot()).toMatchObject({ undoQuestion: 'one', canUndoScript: false, changedBytes: true });
  expect(names()).toContain('begin');
  await session.undoScript();
  expect(session.snapshot()).toMatchObject({ undoQuestion: undefined, changedBytes: false, isAnalysisComplete: true });
  expect(names()).toContain('main');
  expect(names()).not.toContain('begin');
  expect(comment()).toBe('');
  expect(await session.flush()).toBe(true);
  const log = (await readLog(project.id))!.map(({ text }) => text), at = log.indexOf('Function main renamed to begin');
  expect(log.slice(at, at + 5)).toEqual([
    'Function main renamed to begin', `Comment at ${main}: reads the key`, 'Command: wx 9090 @ ' + main, '2 bytes changed at file offset 0x1115', 'Changes of the assistant undone',
  ]);
  await session.close();
});

withEngine('offers no undo once somebody else has changed something in between', async () => {
  const { session, keep, names } = await openTab();
  await keep('rename_function', { address: main, name: 'begin' });
  await session.editAnnotation({ kind: 'comment', address: main, value: 'mine' });
  expect(session.snapshot().undoQuestion).toBeUndefined();
  await keep('rename_function', { address: main, name: 'start_here' });
  expect(session.snapshot().undoQuestion).toBeUndefined();
  // the next question begins anew.
  await keep('rename_function', { address: main, name: 'third' }, 'two');
  expect(session.snapshot().undoQuestion).toBe('two');
  await session.undoScript();
  expect(names()).toContain('start_here');
  await session.close();
});
