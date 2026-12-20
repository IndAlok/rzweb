import { expect, it } from 'vitest';
import { anthropic } from '../anthropic';
import { chat } from '../chat';
import { responses } from '../responses';
import { eventReader } from '../stream';
import { withoutThinking } from '../turns';
import type { Dialect, Piece, Reply, Setup, Turn } from '../types';
import * as streams from './streams';
import { conversation, question, setup } from './streams';

function read(dialect: Dialect, from: Setup, parts: Uint8Array[]) {
  const reader = dialect.reader(from), shown: Piece[] = [];
  const take = eventReader(data => { if (data !== '[DONE]') reader.take(JSON.parse(data), piece => shown.push(piece)); });
  parts.forEach(take);
  return { answer: reader.end(), shown };
}
const whole = (dialect: Dialect, from: Setup, text: string) => read(dialect, from, [new TextEncoder().encode(text)]);
const result = (id: string, text = 'main') => ({ id, name: 'functions', text });

const cases: [string, Dialect, Setup, string][] = [
  ['anthropic', anthropic, setup('anthropic'), streams.anthropicTools],
  ['anthropic refusal', anthropic, setup('anthropic'), streams.anthropicRefused],
  ['openai', responses, setup('openai'), streams.responsesTools],
  ['chat in pieces', chat, setup('vllm'), streams.chatTools],
  ['gemini', chat, setup('gemini'), streams.geminiTools],
  ['openrouter', chat, setup('openrouter'), streams.openrouterTools],
];

it.each(cases)('%s reads the same wherever the stream is cut', (_name, dialect, from, text) => {
  for (const ends of ['\n', '\r\n', '\r']) {
    const bytes = new TextEncoder().encode(text.replace(/\n/g, ends));
    const expected = whole(dialect, from, text);
    expect(expected.answer).not.toBeNull();
    for (let at = 0; at <= bytes.length; at++) expect(read(dialect, from, [bytes.slice(0, at), bytes.slice(at)])).toEqual(expected);
    expect(read(dialect, from, Array.from(bytes, byte => Uint8Array.of(byte)))).toEqual(expected);
  }
});

it.each([cases[0], cases[2]])('%s takes no answer from a stream that broke off', (_name, dialect, from, text) => {
  const bytes = new TextEncoder().encode(text);
  for (let at = 0; at < bytes.length - 1; at++) expect(read(dialect, from, [bytes.slice(0, at)]).answer).toBeNull();
});

it('chat takes no answer without its end', () => {
  const text = streams.chatTools, end = text.indexOf('"finish_reason":"tool_calls"');
  for (let at = 0; at < end; at += 7) expect(whole(chat, setup('vllm'), text.slice(0, at)).answer).toBeNull();
});

it('anthropic: text, thinking, two calls, usage, and everything goes back unchanged', () => {
  const from = setup('anthropic', 'model-a', { workspace: 'wrkspc_1' });
  const { answer, shown } = whole(anthropic, from, streams.anthropicTools);
  expect(shown).toEqual([{ thinking: true }, { thinking: true }, { text: 'Ich schaue nach: ' }, { text: 'größe 名前 😀' }, { call: 'functions' }, { call: 'functions' }]);
  expect(answer).toMatchObject({ end: 'tools', usage: { input: 1012, cached: 900, output: 57 }, reply: { text: 'Ich schaue nach: größe 名前 😀' } });
  expect(answer!.reply.calls.map(call => [call.id, call.args])).toEqual([['toolu_1', { filter: 'main' }], ['toolu_2', {}]]);
  const turns: Turn[] = [question, answer!.reply, { role: 'results', results: [result('toolu_1'), { ...result('toolu_2', 'No such file'), failed: true }] }];
  const body: any = anthropic.body(from, conversation(...turns));
  expect(body).toMatchObject({ model: 'model-a', max_tokens: 8192, stream: true, cache_control: { type: 'ephemeral' }, system: 'Explain programs.' });
  expect(body).not.toHaveProperty('temperature');
  expect(body.messages).toEqual([
    { role: 'user', content: question.text },
    { role: 'assistant', content: [
      { type: 'thinking', thinking: 'the user asks', signature: 'EqQB+/=' }, { type: 'redacted_thinking', data: 'abc' }, { type: 'text', text: 'Ich schaue nach: größe 名前 😀' },
      { type: 'tool_use', id: 'toolu_1', name: 'functions', input: { filter: 'main' } }, { type: 'tool_use', id: 'toolu_2', name: 'functions', input: {} },
    ] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'main' }, { type: 'tool_result', tool_use_id: 'toolu_2', content: 'No such file', is_error: true }] },
  ]);
  expect(anthropic.headers(from)).toMatchObject({ authorization: 'Bearer key-123', 'anthropic-workspace-id': 'wrkspc_1', 'anthropic-dangerous-direct-browser-access': 'true' });
  // another model of the same provider reads the thinking, another provider gets text and calls only.
  expect((anthropic.body(setup('anthropic', 'model-b'), conversation(...turns)) as any).messages[1]).toEqual(body.messages[1]);
  expect((anthropic.body(from, conversation(...withoutThinking(turns))) as any).messages[1].content.map((part: any) => part.type)).toEqual(['text', 'tool_use', 'tool_use']);
  expect((chat.body(setup('gemini'), conversation(...turns)) as any).messages.slice(2)).toEqual([
    { role: 'assistant', content: 'Ich schaue nach: größe 名前 😀', tool_calls: [
      { id: 'toolu_1', type: 'function', function: { name: 'functions', arguments: '{"filter": "ma\\u0069n"}' }, extra_content: { google: { thought_signature: 'skip_thought_signature_validator' } } },
      { id: 'toolu_2', type: 'function', function: { name: 'functions', arguments: '{}' } },
    ] },
    { role: 'tool', name: 'functions', tool_call_id: 'toolu_1', content: 'main' }, { role: 'tool', name: 'functions', tool_call_id: 'toolu_2', content: 'Failed: No such file' },
  ]);
  expect(JSON.stringify(responses.body(setup('openai'), conversation(...turns)))).not.toContain('thinking');
});

it('openai: the finished items go back in their order, and nothing is kept there', () => {
  const from = setup('openai');
  const { answer, shown } = whole(responses, from, streams.responsesTools);
  expect(shown).toEqual([{ thinking: true }, { text: 'I look: ' }, { text: 'größe 😀' }, { call: 'functions' }, { call: 'functions' }]);
  expect(answer).toMatchObject({ end: 'tools', usage: { input: 500, cached: 400, output: 20 }, reply: { text: 'I look: größe 😀' } });
  const turns: Turn[] = [question, answer!.reply, { role: 'results', results: [result('call_1'), result('call_2')] }];
  const body: any = responses.body(from, conversation(...turns));
  expect(body.store).toBe(false);
  expect(body.tools).toEqual([{ type: 'function', name: 'functions', description: 'Lists functions.', strict: false, parameters: streams.tools[0].inputSchema }]);
  expect(body.input).toEqual([{ role: 'developer', content: 'Explain programs.' }, { role: 'user', content: question.text }, ...streams.responsesItems,
    { type: 'function_call_output', call_id: 'call_1', output: 'main' }, { type: 'function_call_output', call_id: 'call_2', output: 'main' }]);
  expect((responses.body(setup('openai', 'model-b'), conversation(...turns)) as any).input.slice(2, 5)).toEqual([
    { role: 'assistant', content: 'I look: größe 😀' }, { type: 'function_call', call_id: 'call_1', name: 'functions', arguments: '{"filter":"main"}' }, { type: 'function_call', call_id: 'call_2', name: 'functions', arguments: '{}' },
  ]);
});

it('chat: calls in pieces and calls under one index, with what the server added to them', () => {
  const local = whole(chat, setup('vllm'), streams.chatTools);
  expect(local.shown).toEqual([{ thinking: true }, { text: 'I look: ' }, { text: 'größe 😀' }, { call: 'functions' }, { call: 'functions' }]);
  expect(local.answer).toMatchObject({ end: 'tools', usage: { input: 300, cached: 200, output: 40 } });
  expect(local.answer!.reply.calls.map(call => [call.id, call.args])).toEqual([['call_1', { filter: 'main' }], ['call_2', {}]]);
  expect(local.answer!.reply.native!.parts).toEqual([{ role: 'assistant', content: 'I look: größe 😀', reasoning: 'look first', tool_calls: [
    { id: 'call_1', type: 'function', function: { name: 'functions', arguments: '{"filter":"main"}' } }, { id: 'call_2', type: 'function', function: { name: 'functions', arguments: '{}' } },
  ] }]);

  const gemini = whole(chat, setup('gemini'), streams.geminiTools).answer!;
  expect(gemini.end).toBe('tools');
  expect(gemini.reply.calls.map(call => call.args)).toEqual([{ filter: 'a' }, { filter: 'b' }]);
  const sent: any = chat.body(setup('gemini'), conversation(question, gemini.reply, { role: 'results', results: [result('fc-a'), result('fc-b')] }));
  expect(sent.messages[2].tool_calls[0].extra_content).toEqual({ google: { thought_signature: 'SIG' } });
  expect(sent.messages[2].tool_calls[1]).not.toHaveProperty('extra_content');

  const router = whole(chat, setup('openrouter', 'anthropic/model'), streams.openrouterTools).answer!;
  expect(router.usage).toEqual({ input: 300, cached: 200, output: 40, cost: 0.0125 });
  expect(router.reply.native!.parts[0].reasoning_details).toEqual([{ type: 'reasoning.text', text: 'a', index: 0 }, { type: 'reasoning.encrypted', data: 'b', index: 0 }]);
  expect(chat.body(setup('openrouter', 'anthropic/model'), conversation(question))).toMatchObject({ session_id: 'talk-1', cache_control: { type: 'ephemeral' } });
  expect(chat.body(setup('openrouter', 'other/model'), conversation(question))).not.toHaveProperty('cache_control');
  expect(chat.body(setup('llamacpp'), conversation(question))).toMatchObject({ parallel_tool_calls: true });
  expect(chat.body(setup('ollama'), conversation(question))).not.toHaveProperty('parallel_tool_calls');
  expect(chat.headers(setup('ollama', 'model-a', { key: '' }))).toEqual({});
});

it('chat: an answer whose thinking and text are parts of one list', () => {
  const parts = [{ type: 'thinking', thinking: [{ type: 'text', text: 'look first' }] }, { type: 'text', text: 'It is ' }];
  const event = (content: unknown, finish_reason: string | null = null) => 'data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason }] }) + '\n\n';
  const { answer, shown } = whole(chat, setup('other'), event([parts[0]]) + event([parts[1]]) + event([{ type: 'text', text: 'main.' }], 'stop'));
  expect(shown).toEqual([{ thinking: true }, { text: 'It is ' }, { text: 'main.' }]);
  expect(answer!.reply).toMatchObject({ text: 'It is main.', native: { parts: [{ role: 'assistant', content: [...parts, { type: 'text', text: 'main.' }] }] } });
});

it('a cut answer keeps its text and runs no call', () => {
  for (const [dialect, from, text, end] of [
    [anthropic, setup('anthropic'), streams.anthropicCut('max_tokens'), 'length'], [anthropic, setup('anthropic'), streams.anthropicCut('model_context_window_exceeded'), 'long'],
    [responses, setup('openai'), streams.responsesCut, 'length'], [chat, setup('ollama'), streams.chatCut('length'), 'length'],
  ] as const) {
    const { reply, ...answer } = whole(dialect, from, text).answer!;
    expect(answer.end).toBe(end);
    expect(reply).toEqual({ role: 'assistant', text: expect.stringMatching(/^It/), calls: [] });
  }
});

it('a refusal is one, also after text or a call', () => {
  expect(whole(anthropic, setup('anthropic'), streams.anthropicRefused).answer).toMatchObject({ end: 'refused', refusal: { security: true, text: 'Declined.' }, reply: { calls: [] } });
  expect(whole(responses, setup('openai'), streams.responsesRefused).answer).toMatchObject({ end: 'refused', refusal: { security: false, text: 'I cannot help.' } });
  expect(whole(chat, setup('openrouter'), streams.chatCut('content_filter')).answer).toMatchObject({ end: 'refused', reply: { calls: [] } });
});

it('arguments that are no object are kept as text, and a call without an id gets one', () => {
  const stream = streams.plain({ choices: [{ delta: { tool_calls: [{ function: { name: 'functions', arguments: '[1' } }] }, finish_reason: 'stop' }] });
  const [call] = whole(chat, setup('other'), stream).answer!.reply.calls;
  expect(call).toEqual({ id: expect.stringMatching(/^call_[0-9a-f]{24}$/), name: 'functions', text: '[1' });
});

it('leaves out empty answers, joins questions and gives every call a result', () => {
  const reply: Reply = { role: 'assistant', text: '', calls: [{ id: 'a', name: 'functions', text: '', args: {} }, { id: 'b', name: 'functions', text: '', args: {} }] };
  const turns: Turn[] = [question, { role: 'assistant', text: ' ', calls: [] }, { role: 'user', text: 'And puts?' }, reply, { role: 'results', results: [result('b')] }, question];
  expect((anthropic.body(setup('anthropic'), conversation(...turns)) as any).messages).toEqual([
    { role: 'user', content: 'What does main do?\n\nAnd puts?' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'a', name: 'functions', input: {} }, { type: 'tool_use', id: 'b', name: 'functions', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: 'Stopped before it ran.', is_error: true }, { type: 'tool_result', tool_use_id: 'b', content: 'main' }] },
    { role: 'user', content: question.text },
  ]);
});
