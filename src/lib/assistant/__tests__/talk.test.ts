import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ListedTool } from '../../rizin/toolHost';
import { answer, newTalk, noteOf, ROUNDS, settled, sumOf, withQuestion, type Talk } from '../talk';
import type { Setup } from '../types';
import { anthropicRefused, anthropicText, chatText, plain, setup } from './streams';

const tool = (name: string, effect: ListedTool['effect'] = 'reads'): ListedTool => ({
  name, effect, description: name, annotations: { readOnlyHint: effect === 'reads', destructiveHint: false, openWorldHint: false },
  inputSchema: { $schema: 'draft-7', type: 'object', properties: { context_id: { type: 'string' }, address: { type: 'string' } }, required: ['context_id', 'address'], additionalProperties: false },
});
const listed = [tool('disasm'), tool('xrefs'), tool('checksum'), tool('rename_function', 'changes'), tool('command', 'raw')];
const chat = setup('openrouter');

let fetched: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubGlobal('location', { protocol: 'https:', origin: 'https://rzweb.example' });
  vi.stubGlobal('fetch', fetched = vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

const stream = (text: string) => new Response(text, { headers: { 'content-type': 'text/event-stream' } });
const calling = (...calls: [name: string, args: string][]) => plain({ choices: [{ index: 0, delta: { content: 'I look.', tool_calls: calls.map(([name, args], index) =>
  ({ index, id: 'call_' + index, type: 'function', function: { name, arguments: args } })) }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 100, completion_tokens: 10, cost: 0.5 } });
const sent = (at: number) => JSON.parse(fetched.mock.calls[at][1].body);
const reads = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] });

function start(from: Setup, call = vi.fn(async (..._: any[]) => reads({ ops: ['push rbp\n  x'] }) as any), talk: Talk = withQuestion(newTalk(listed, from), 'What does main do?', from)) {
  const control = new AbortController(), seen: Talk[] = [talk];
  const done = answer(talk, { setup: from, signal: control.signal, call, update: next => { seen.push(next); }, waiting: () => {} });
  const last = () => seen[seen.length - 1];
  return { done, call, seen, stop: () => control.abort(), last, question: () => last().questions[last().questions.length - 1] };
}

it('runs the tools the model asks for, one after another, and gives it their results', async () => {
  fetched.mockResolvedValueOnce(stream(calling(['disasm', '{"address":"0x10"}'], ['xrefs', '{"address":"0x20"}']))).mockResolvedValueOnce(stream(chatText));
  const { done, call, seen, question } = start(chat);
  await done;
  expect(call.mock.calls.map(([name, args]) => [name, args])).toEqual([['disasm', { address: '0x10' }], ['xrefs', { address: '0x20' }]]);
  expect(seen.map(({ questions: [{ steps }] }) => steps.map(({ state }) => state).join(' ')).filter((states, at, all) => states !== all[at - 1]))
    .toEqual(['', 'waiting waiting', 'running waiting', 'done waiting', 'done running', 'done done']);
  expect(sent(1).messages.slice(1).map(({ role, content }: any) => [role, content])).toEqual([
    ['user', 'What does main do?'], ['assistant', 'I look.'], ['tool', '{"ops": ["push rbp\\n  x"]}'], ['tool', '{"ops": ["push rbp\\n  x"]}'],
  ]);
  expect(question()).toMatchObject({ end: 'done', usage: { input: 100, output: 10, cost: 0.5 }, to: { name: 'OpenRouter', host: 'openrouter.ai', model: 'model-a' } });
  expect(question().draft).toBeUndefined();
  // the beginning stays the same, so that the provider can keep it.
  expect(sent(1).messages.slice(0, 2)).toEqual(sent(0).messages);
  expect(sent(1).tools).toEqual(sent(0).tools);
});

it('offers only reading tools, without the name of the project', () => {
  const { tools } = newTalk(listed, chat);
  expect(tools.map(({ name }) => name)).toEqual(['disasm', 'xrefs', 'checksum']);
  expect(tools[0].inputSchema).toEqual({ type: 'object', properties: { address: { type: 'string' } }, required: ['address'], additionalProperties: false });
  expect(newTalk(listed, setup('ollama', 'small', { model: { id: 'small', name: 'small', context: 32_768 } })).tools.map(({ name }) => name)).toEqual(['disasm', 'xrefs']);
});

it('runs no tool that was not offered, and tells the model what went wrong', async () => {
  fetched.mockResolvedValueOnce(stream(calling(['rename_function', '{"address":"0x10"}'], ['command', '{}'], ['disasm', '{"addr'], ['xrefs', '{}'], ['checksum', '{}'])))
    .mockResolvedValueOnce(stream(chatText));
  const call = vi.fn(async (name: string) => {
    if (name === 'checksum') throw new Error('The engine has stopped.');
    return { ...reads({ code: 'invalid' }), isError: true };
  });
  const { done, question } = start(chat, call);
  await done;
  expect(call.mock.calls.map(([name]) => name)).toEqual(['xrefs', 'checksum']);
  expect(question().steps.map(({ state }) => state)).toEqual(Array(5).fill('failed'));
  expect(sent(1).messages.slice(3).map(({ content }: any) => content)).toEqual([
    'Failed: There is no tool rename_function in this conversation.', 'Failed: There is no tool command in this conversation.', 'Failed: The arguments are not a JSON object.',
    'Failed: {"code": "invalid"}', 'Failed: The engine has stopped.',
  ]);
});

it('cuts a long result and says so', async () => {
  fetched.mockImplementation(async () => stream(fetched.mock.calls.length % 2 ? calling(['disasm', '{}']) : chatText));
  const long = vi.fn(async () => ({ content: [{ type: 'text' as const, text: '😀'.repeat(30_000) }] }));
  await start(chat, long).done;
  expect(sent(1).messages[3].content).toBe('😀'.repeat(20_000) + '\n[cut after 40000 of 60000 characters, ask for a smaller page]');
  await start(setup('ollama', 'small', { model: { id: 'small', name: 'small', context: 8191 } }), long).done;
  expect(sent(3).messages[3].content).toBe('😀'.repeat(4095) + '\n[cut after 8191 of 60000 characters, ask for a smaller page]');
});

it('stops a running tool, keeps what was read, and the next question goes on from there', async () => {
  fetched.mockResolvedValueOnce(stream(calling(['disasm', '{}'], ['xrefs', '{}'], ['checksum', '{}'])));
  const { done, stop, call, question, last } = start(chat, vi.fn((name: string, _: unknown, signal: AbortSignal) => name === 'disasm' ? Promise.resolve(reads(1))
    : new Promise((_done, fail) => signal.addEventListener('abort', () => fail(new Error('stopped'))))));
  await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(2));
  stop();
  await done;
  expect(question()).toMatchObject({ end: 'stopped', steps: [{ state: 'done' }, { state: 'stopped' }, { state: 'stopped' }] });
  expect(fetched).toHaveBeenCalledTimes(1);
  fetched.mockResolvedValueOnce(stream(chatText));
  await start(chat, undefined, withQuestion(last(), 'And now?', chat)).done;
  expect(sent(1).messages.slice(3).map(({ content }: any) => content)).toEqual(['1', 'Failed: Stopped before it ran.', 'Failed: Stopped before it ran.', 'And now?']);
});

it('keeps the text of an answer that was stopped', async () => {
  fetched.mockImplementation(async (_: string, { signal }: RequestInit) => new Response(new ReadableStream({ start(out) {
    out.enqueue(new TextEncoder().encode(plain({ choices: [{ index: 0, delta: { content: 'It pr' }, finish_reason: null }] }).replace('data: [DONE]\n\n', '')));
    signal!.addEventListener('abort', () => out.error(new DOMException('x', 'AbortError')));
  } })));
  const { done, stop, question } = start(chat);
  await vi.waitFor(() => expect(question().draft?.text).toBe('It pr'));
  stop();
  await done;
  expect(question()).toMatchObject({ end: 'stopped', turns: [{ role: 'assistant', text: 'It pr', calls: [] }] });
  expect(question().draft).toBeUndefined();
});

it(`asks the person after ${ROUNDS} rounds, and goes on from there`, async () => {
  fetched.mockImplementation(async () => stream(calling(['disasm', '{}'])));
  const { done, question, last } = start(chat);
  await done;
  expect(question().end).toBe('rounds');
  expect(fetched).toHaveBeenCalledTimes(ROUNDS);
  fetched.mockResolvedValueOnce(stream(chatText));
  const next = start(chat, undefined, last());
  await next.done;
  expect(next.question()).toMatchObject({ end: 'done' });
  expect(sent(ROUNDS).messages).toHaveLength(2 + 2 * ROUNDS);
});

it('leaves a refused question out of the next one', async () => {
  const from = setup('anthropic');
  fetched.mockResolvedValueOnce(stream(anthropicRefused)).mockResolvedValueOnce(stream(anthropicText));
  const { done, question, last } = start(from);
  await done;
  expect(question()).toMatchObject({ end: 'refused', refusal: { text: 'Declined.' } });
  await start(from, undefined, withQuestion(last(), 'Name it.', from)).done;
  expect(sent(1).messages).toEqual([{ role: 'user', content: 'Name it.' }]);
});

it('ends with the problem of the provider, and the same question can be asked again', async () => {
  fetched.mockResolvedValueOnce(new Response('{"error":{"message":"No auth credentials found","code":401}}', { status: 401 }));
  const { done, question, last } = start(chat);
  await done;
  expect(question()).toMatchObject({ end: 'problem', problem: { kind: 'key' } });
  fetched.mockResolvedValueOnce(stream(chatText));
  const again = start(chat, undefined, last());
  await again.done;
  expect(again.question()).toMatchObject({ end: 'done', turns: [{ text: 'It prints.' }] });
  expect(again.question().problem).toBeUndefined();
  expect(sent(1).messages).toEqual(sent(0).messages);
});

it('says when an answer is empty', async () => {
  fetched.mockResolvedValueOnce(stream(plain({ choices: [{ index: 0, delta: { content: '' }, finish_reason: 'stop' }] })));
  const { done, question } = start(chat);
  await done;
  expect(question().end).toBe('empty');
});

it('takes a question that a closed page left as stopped, and adds up what was used', () => {
  const talk = withQuestion(newTalk(listed, chat), 'x', chat);
  talk.questions[0].steps = [{ state: 'done', time: 3 }, { state: 'running' }];
  expect(settled(talk).questions[0]).toMatchObject({ end: 'stopped', steps: [{ state: 'done' }, { state: 'stopped' }] });
  expect(sumOf([{ input: 1, cached: 0, output: 2 }, { input: 3, cached: 2, output: 4, cost: 0.1 }])).toEqual({ input: 4, cached: 2, output: 6, cost: 0.1 });
});

it('gives the notes the questions and answers without the steps', () => {
  const asked = withQuestion(newTalk([], setup('openai')), 'What is it?', setup('openai'));
  const talk: Talk = { ...asked, questions: [{ ...asked.questions[0], turns: [{ role: 'assistant', text: ' A tool. ', calls: [] }, { role: 'results', results: [{ id: '1', name: 'x', text: 'secret' }] }, { role: 'assistant', text: '', calls: [] }] }] };
  expect(noteOf(talk)).toBe('Question: What is it?\n\nA tool.\n\n(model-a, not checked)');
});
