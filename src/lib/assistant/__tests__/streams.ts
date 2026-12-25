import type { Conversation, ProviderId, Setup } from '../types';
import { providers } from '../providers';

export const setup = (provider: ProviderId, model = 'model-a', more: Partial<Setup> = {}): Setup =>
  ({ provider, address: providers[provider].address, key: 'key-123', model: { id: model, name: model }, ...more });

export const tools = [{ name: 'functions', description: 'Lists functions.', inputSchema: { type: 'object', properties: { filter: { type: 'string' } } } }];
export const conversation = (...turns: Conversation['turns']): Conversation => ({ id: 'talk-1', system: 'Explain programs.', tools, turns });
export const question = { role: 'user' as const, text: 'What does main do?' };

export const named = (...events: any[]) => events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('');
export const plain = (...events: any[]) => events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('') + 'data: [DONE]\n\n';

const block = (index: number, content_block: object, ...deltas: object[]) => [
  { type: 'content_block_start', index, content_block }, ...deltas.map(delta => ({ type: 'content_block_delta', index, delta })), { type: 'content_block_stop', index },
];
const begin = { type: 'message_start', message: { role: 'assistant', content: [], stop_reason: null, usage: { input_tokens: 12, cache_creation_input_tokens: 100, cache_read_input_tokens: 900, output_tokens: 1 } } };
const finish = (stop_reason: string, more = {}) => [{ type: 'message_delta', delta: { stop_reason, stop_sequence: null, ...more }, usage: { output_tokens: 57 } }, { type: 'message_stop' }];

export const anthropicTools = named(begin,
  ...block(0, { type: 'thinking', thinking: '', signature: '' }, { type: 'thinking_delta', thinking: 'the user ' }, { type: 'thinking_delta', thinking: 'asks' }, { type: 'signature_delta', signature: 'EqQB+/=' }),
  ...block(1, { type: 'redacted_thinking', data: 'abc' }),
  { type: 'ping' },
  ...block(2, { type: 'text', text: '' }, { type: 'text_delta', text: 'Ich schaue nach: ' }, { type: 'text_delta', text: 'größe 名前 😀' }),
  ...block(3, { type: 'tool_use', id: 'toolu_1', name: 'functions', input: {} }, { type: 'input_json_delta', partial_json: '' }, { type: 'input_json_delta', partial_json: '{"filter":' }, { type: 'input_json_delta', partial_json: ' "ma\\u0069n"}' }),
  { type: 'something_new', index: 9 },
  ...block(4, { type: 'tool_use', id: 'toolu_2', name: 'functions', input: {} }),
  ...finish('tool_use'));
export const anthropicText = named(begin, ...block(0, { type: 'text', text: '' }, { type: 'text_delta', text: 'It prints.' }), ...finish('end_turn'));
export const anthropicRefused = named(begin, ...block(0, { type: 'text', text: '' }, { type: 'text_delta', text: 'Well' }),
  ...finish('refusal', { stop_details: { type: 'refusal', category: 'cyber', explanation: 'Declined.' } }));
export const anthropicCut = (reason: string) => named(begin, ...block(0, { type: 'text', text: '' }, { type: 'text_delta', text: 'It pr' }),
  ...block(1, { type: 'tool_use', id: 'toolu_3', name: 'functions', input: {} }, { type: 'input_json_delta', partial_json: '{"fil' }), ...finish(reason));
export const anthropicOverloaded = named(begin, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } });

const reasoning = { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'gAAA' };
const message = { type: 'message', id: 'msg_1', role: 'assistant', phase: 'commentary', status: 'completed', content: [{ type: 'output_text', text: 'I look: größe 😀', annotations: [] }] };
const call = (at: number, args: string) => ({ type: 'function_call', id: 'fc_' + at, call_id: 'call_' + at, name: 'functions', arguments: args, status: 'completed' });
const usage = { input_tokens: 500, input_tokens_details: { cached_tokens: 400 }, output_tokens: 20, output_tokens_details: { reasoning_tokens: 5 } };
export const responsesItems = [reasoning, message, call(1, '{"filter":"main"}'), call(2, '{}')];
export const responsesTools = named(
  { type: 'response.created', response: { status: 'in_progress' } }, { type: 'response.in_progress', response: {} },
  { type: 'response.output_item.added', output_index: 0, item: { ...reasoning, encrypted_content: '' } }, { type: 'response.output_item.done', output_index: 0, item: reasoning },
  { type: 'response.output_item.added', output_index: 1, item: { ...message, content: [] } }, { type: 'response.content_part.added', output_index: 1, content_index: 0 },
  { type: 'response.output_text.delta', output_index: 1, delta: 'I look: ' }, { type: 'response.output_text.delta', output_index: 1, delta: 'größe 😀' },
  { type: 'response.output_text.done', output_index: 1, text: 'I look: größe 😀' }, { type: 'response.output_item.done', output_index: 1, item: message },
  { type: 'response.output_item.added', output_index: 2, item: call(1, '') }, { type: 'response.output_item.added', output_index: 3, item: call(2, '') },
  { type: 'response.function_call_arguments.delta', output_index: 2, delta: '{"filter":' }, { type: 'response.function_call_arguments.delta', output_index: 3, delta: '{}' },
  { type: 'response.output_item.done', output_index: 3, item: call(2, '{}') }, { type: 'response.output_item.done', output_index: 2, item: call(1, '{"filter":"main"}') },
  { type: 'response.completed', response: { status: 'completed', output: responsesItems, usage } });
export const responsesRefused = named({ type: 'response.refusal.delta', output_index: 0, delta: 'I cannot ' }, { type: 'response.refusal.delta', output_index: 0, delta: 'help.' },
  { type: 'response.completed', response: { status: 'completed', usage } });
export const responsesCut = named({ type: 'response.output_text.delta', output_index: 0, delta: 'It' },
  { type: 'response.output_item.done', output_index: 0, item: { ...message, status: 'incomplete', content: [{ type: 'output_text', text: 'It' }] } },
  { type: 'response.incomplete', response: { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, usage } });

const chunk = (delta: object, finish_reason: string | null = null, more = {}) => ({ id: 'x', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }], ...more });
const chatUsage = { prompt_tokens: 300, completion_tokens: 40, prompt_tokens_details: { cached_tokens: 200 } };
const piece = (index: number, id: string | null, name: string | null, args: string) => ({ index, id, type: id ? 'function' : null, function: { name, arguments: args } });
export const chatTools = plain(chunk({ role: 'assistant', content: null }), chunk({ reasoning: 'look ' }), chunk({ reasoning: 'first' }), chunk({ content: 'I look: ' }), chunk({ content: 'größe 😀' }),
  chunk({ tool_calls: [piece(0, 'call_1', 'functions', '')] }), chunk({ tool_calls: [piece(0, null, null, '{"filter"'), piece(1, 'call_2', 'functions', '')] }),
  chunk({ tool_calls: [piece(0, null, null, ':"main"}')] }), chunk({}, 'tool_calls'), { id: 'x', choices: [], usage: chatUsage });
// all calls whole, under one index, with a signature.
export const geminiTools = plain(chunk({ role: 'assistant', tool_calls: [{ ...piece(0, 'fc-a', 'functions', '{"filter":"a"}'), extra_content: { google: { thought_signature: 'SIG' } } }] }),
  chunk({ role: 'assistant', tool_calls: [piece(0, 'fc-b', 'functions', '{"filter":"b"}')] }), chunk({ role: 'assistant' }, 'stop', { usage: chatUsage }));
export const openrouterTools = ': OPENROUTER PROCESSING\n\n' + plain(chunk({ content: '', reasoning_details: [{ type: 'reasoning.text', text: 'a', index: 0 }] }), chunk({ reasoning_details: [{ type: 'reasoning.encrypted', data: 'b', index: 0 }] }),
  chunk({ tool_calls: [piece(0, '814890118', 'functions', '{"filter":"main"}')] }, 'tool_calls'), chunk({ content: '', role: 'assistant' }, 'tool_calls', { usage: { ...chatUsage, cost: 0.0125 } }));
export const openrouterError = plain({ id: 'x', error: { code: 502, message: 'Provider disconnected unexpectedly' }, choices: [{ index: 0, delta: { content: '' }, finish_reason: 'error' }] });
export const chatText = plain(chunk({ content: 'It prints.' }), chunk({}, 'stop'));
export const chatCut = (reason: string) => plain(chunk({ content: 'It' }), chunk({ tool_calls: [piece(0, 'c', 'functions', '{"fi')] }), chunk({}, reason));
