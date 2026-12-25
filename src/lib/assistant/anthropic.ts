import { problemFrom } from './problems';
import { nativeParts, origin, readCall, sendable } from './turns';
import type { Answer, Dialect, ToolCall, Turn } from './types';

const VERSION = '2026-10-21';

// thinking counts as part of the answer.
const LARGEST = 32_000;

export const anthropic: Dialect = {
  path: '/v1/messages',

  headers: ({ key, workspace }) => ({
    authorization: 'Bearer ' + key,
    'anthropic-version': VERSION,
    'anthropic-dangerous-direct-browser-access': 'true',
    ...workspace ? { 'anthropic-workspace-id': workspace } : {},
  }),

  body: (setup, { system, tools, turns }) => ({
    model: setup.model.id,
    max_tokens: Math.min(setup.model.largestAnswer ?? 8192, LARGEST),
    stream: true,
    cache_control: { type: 'ephemeral' },
    system,
    ...tools.length ? { tools: tools.map(({ name, description, inputSchema }) => ({ name, description, input_schema: inputSchema })) } : {},
    messages: sendable(turns).map((turn: Turn) => {
      if (turn.role === 'user') return { role: 'user', content: turn.text };
      if (turn.role === 'results') return { role: 'user', content: turn.results.map(({ id, text, failed }) =>
        ({ type: 'tool_result', tool_use_id: id, content: text, ...failed ? { is_error: true } : {} })) };
      return { role: 'assistant', content: nativeParts(turn, setup) ?? [
        ...turn.text.trim() ? [{ type: 'text', text: turn.text }] : [],
        ...turn.calls.map(({ id, name, args }) => ({ type: 'tool_use', id, name, input: args ?? {} })),
      ] };
    }),
  }),

  reader(setup) {
    const blocks: any[] = [], written: string[] = [];
    const calls = new Map<number, ToolCall>();
    let usage: any, stop: string | null = null, details: any, finished = false;
    return {
      take(event, show) {
        const { index, delta } = event;
        switch (event.type) {
          case 'message_start':
            usage = event.message?.usage;
            break;
          case 'content_block_start': {
            const block = blocks[index] = { ...event.content_block };
            written[index] = '';
            if (block.type === 'text' && block.text) show({ text: block.text });
            else if (block.type === 'tool_use') show({ call: block.name });
            else if (block.type === 'thinking' || block.type === 'redacted_thinking') show({ thinking: true });
            break;
          }
          case 'content_block_delta': {
            const block = blocks[index];
            if (delta.type === 'text_delta') {
              block.text += delta.text;
              show({ text: delta.text });
            } else if (delta.type === 'thinking_delta') block.thinking += delta.thinking;
            else if (delta.type === 'signature_delta') block.signature = delta.signature;
            else if (delta.type === 'input_json_delta') written[index] += delta.partial_json;
            break;
          }
          case 'content_block_stop': {
            const block = blocks[index];
            if (block.type !== 'tool_use') break;
            const call = readCall(block.id, block.name, written[index]);
            block.input = call.args ?? {};
            calls.set(index, call);
            break;
          }
          case 'message_delta':
            usage = { ...usage, ...event.usage };
            stop = delta?.stop_reason ?? stop;
            details = delta?.stop_details ?? details;
            break;
          case 'message_stop':
            finished = true;
            break;
          case 'error':
            throw problemFrom(setup, event);
        }
      },

      end(): Answer | null {
        if (!finished || !stop) return null;
        const text = blocks.filter(block => block.type === 'text').map(block => block.text).join('');
        const read = usage?.cache_read_input_tokens ?? 0;
        const answer = {
          reply: { role: 'assistant' as const, text, calls: [] as ToolCall[] },
          usage: usage && { input: (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + read, cached: read, output: usage.output_tokens ?? 0 },
        };
        if (stop === 'refusal') return { ...answer, end: 'refused', refusal: { security: details?.category === 'cyber', text: details?.explanation ?? '' } };
        // the last block can be cut, only its text can go back.
        if (stop === 'max_tokens') return { ...answer, end: 'length' };
        if (stop === 'model_context_window_exceeded') return { ...answer, end: 'long' };
        // an empty text is sent but not taken back.
        const native = { from: origin(setup), parts: blocks.filter(block => block.type !== 'text' || block.text.trim()) };
        return { ...answer, reply: { ...answer.reply, calls: [...calls.values()], native }, end: calls.size ? 'tools' : 'done' };
      },
    };
  },
};
