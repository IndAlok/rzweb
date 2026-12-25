import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useTabStore } from '@/stores/tabStore';
import { deleteContext } from '../../rizin/contextStore';
import { talksOf } from '../kept';
import { chooseProvider, setupOf, useSetup } from '../setupStore';
import { ask, choose, goOn, openTalks, remove, stop, takeBack, useTalks, type Program } from '../talks';
import { chatText, plain, setup } from './streams';

const from = setup('openrouter');
const listed = [{ name: 'disasm', description: '', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false as const }, effect: 'reads' as const }];
const program: Program = { listTools: vi.fn(async () => listed), callTool: vi.fn(async () => ({ content: [{ type: 'text' as const, text: '{}' }] })), changeTool: vi.fn(), undoScript: vi.fn() };
const calling = plain({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'c', function: { name: 'disasm', arguments: '{}' } }] }, finish_reason: 'tool_calls' }] });
const stream = (text: string) => new Response(text);
const forever = (_: string, { signal }: RequestInit) => new Promise<Response>((_done, fail) => signal!.addEventListener('abort', () => fail(new DOMException('x', 'AbortError'))));
const at = (project: string) => useTalks.getState()[project]!;
const forget = (project: string) => useTalks.setState({ [project]: undefined });

let fetched: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubGlobal('location', { protocol: 'https:', origin: 'https://rzweb.example' });
  vi.stubGlobal('fetch', fetched = vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

it('keeps the conversations of a project until they are deleted, one by one or with the project', async () => {
  fetched.mockImplementation(async () => stream(chatText));
  await openTalks('p1', false);
  await ask('p1', 'one', from, program, false);
  await ask('p1', 'two', from, program, false);
  const [first] = at('p1').list!;
  expect(first.questions.map(({ text, end }) => [text, end])).toEqual([['one', 'done'], ['two', 'done']]);
  choose('p1');
  await ask('p1', 'three', from, program, false);
  expect(at('p1').list).toHaveLength(2);
  forget('p1');
  await openTalks('p1', false);
  expect(at('p1').list!.find(({ id }) => id === first.id)).toEqual(first);
  await remove('p1', first.id);
  expect((await talksOf('p1')).map(({ questions }) => questions[0].text)).toEqual(['three']);
  await deleteContext('p1');
  expect(await talksOf('p1')).toEqual([]);
});

it('never stores the conversation of a private tab', async () => {
  fetched.mockImplementation(async () => stream(chatText));
  await openTalks('private', true);
  await ask('private', 'one', from, program, true);
  expect(at('private').list).toHaveLength(1);
  expect(await talksOf('private')).toEqual([]);
});

it('takes one question at a time, and stops it', async () => {
  fetched.mockImplementation(forever);
  await openTalks('p2', false);
  const running = ask('p2', 'one', from, program, false);
  void ask('p2', 'again', from, program, false);
  await vi.waitFor(() => expect(fetched).toHaveBeenCalled());
  expect(at('p2').running).toMatchObject({ id: at('p2').current });
  stop('p2');
  await running;
  expect(at('p2').running).toBeUndefined();
  expect(at('p2').list![0].questions).toMatchObject([{ text: 'one', end: 'stopped' }]);
  fetched.mockImplementation(async () => stream(chatText));
  await goOn('p2', from, program, false);
  expect(at('p2').list![0].questions).toMatchObject([{ text: 'one', end: 'done' }]);
});

it('goes on only after the changes are taken back, and tells the model', async () => {
  fetched.mockImplementationOnce(async () => stream(calling)).mockImplementation(forever);
  await openTalks('p6', false);
  const running = ask('p6', 'rename it', from, program, false);
  await vi.waitFor(() => expect(fetched).toHaveBeenCalledTimes(2));
  stop('p6');
  await running;
  useTalks.setState(all => ({ p6: { ...all.p6, list: all.p6!.list!.map(talk => ({ ...talk, questions: talk.questions.map(question => (
    { ...question, steps: question.steps.map(step => ({ ...step, change: { kind: 'function', address: '0x1', previous: 'a', value: 'b' } as never })) })) })) } }));
  let undone = () => {};
  const undo = takeBack('p6', at('p6').current!, 0, { ...program, undoScript: () => new Promise<void>(resolve => { undone = resolve; }) }, false);
  fetched.mockImplementation(async () => stream(chatText));
  const again = goOn('p6', from, program, false);
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(fetched).toHaveBeenCalledTimes(2);
  undone();
  await Promise.all([undo, again]);
  expect(String(fetched.mock.calls[2][1].body)).toContain('has taken back every change of this question');
  expect(at('p6').list![0].questions).toMatchObject([{ end: 'done', steps: [{ undone: true }] }]);

  const failed = takeBack('p6', at('p6').current!, 0, { ...program, undoScript: async () => { throw new Error('not saved'); } }, false);
  await Promise.all([expect(failed).rejects.toThrow('not saved'), ask('p6', 'and now?', from, program, false)]);
  expect(at('p6').list![0].questions).toMatchObject([{ end: 'done' }, { text: 'and now?', end: 'done' }]);
});

it('shows what a closed page left in the middle as stopped', async () => {
  fetched.mockImplementationOnce(async () => stream(calling)).mockImplementation(forever);
  await openTalks('p3', false);
  void ask('p3', 'one', from, program, false);
  await vi.waitFor(async () => expect((await talksOf('p3'))[0]?.questions[0].turns).toHaveLength(2));
  forget('p3');
  await openTalks('p3', false);
  expect(at('p3').list![0].questions[0]).toMatchObject({ end: 'stopped', steps: [{ state: 'done' }] });
});

it('ends the question and forgets the conversation when the file is closed', async () => {
  fetched.mockImplementation(forever);
  const id = useTabStore.getState().openTab({ id: 'p4', name: 'a' } as never);
  await openTalks(id, false);
  const running = ask(id, 'one', from, program, false);
  await vi.waitFor(() => expect(fetched).toHaveBeenCalled());
  useTabStore.getState().closeTab(id);
  await running;
  await vi.waitFor(() => expect(useTalks.getState()[id]).toBeUndefined());
  expect((await talksOf(id))[0].questions[0].end).toBe('stopped');
});

it('says so when the program cannot tell its tools, and can be asked again', async () => {
  await openTalks('p5', false);
  await expect(ask('p5', 'one', from, { ...program, listTools: async () => { throw new Error('no engine'); } }, false)).rejects.toThrow('no engine');
  expect(at('p5')).toMatchObject({ list: [], running: undefined });
});

it('writes the key into the storage of the browser only when that is wanted', () => {
  const stored = new Map<string, string>();
  vi.stubGlobal('window', { localStorage: { getItem: (name: string) => stored.get(name) ?? null, setItem: (name: string, value: string) => stored.set(name, value) } });
  const text = () => [...stored.values()].join();
  chooseProvider('openrouter');
  expect(setupOf(useSetup.getState())).toBeNull();
  useSetup.setState({ key: 'key-123', model: from.model, told: ['openrouter.ai'] });
  expect(setupOf(useSetup.getState())).toEqual(from);
  expect(text()).toContain('openrouter');
  expect(text()).not.toContain('key-123');
  useSetup.setState({ keep: true });
  expect(text()).toContain('key-123');
  useSetup.setState({ keep: false });
  expect(text()).not.toContain('key-123');
  chooseProvider('ollama');
  expect(useSetup.getState()).toMatchObject({ key: '', model: null, told: ['openrouter.ai'] });
});
