import { problemFrom } from './problems';
import { nativeParts, origin, readCall, sendable } from './turns';
import type { Answer, Dialect } from './types';

// what a server adds to a message or a call goes back to it, thinking and signatures are among it.
function merge(into: Record<string, any>, from: Record<string, any>, once: string[] = []) {
  for (const [name, value] of Object.entries(from)) {
    const had = into[name];
    if (value === null || value === undefined || name === 'index' || name === 'role') continue;
    if (once.includes(name)) into[name] = had || value;
    else if (typeof value === 'string' && typeof had === 'string') into[name] = had + value;
    else if (Array.isArray(value) && Array.isArray(had)) into[name] = [...had, ...value];
    else if (typeof value === 'object' && !Array.isArray(value)) merge(into[name] = { ...had }, value, once);
    else into[name] = value;
  }
}

// ids stay unique in a conversation when a server sends none.
const newId = () => 'call_' + Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => byte.toString(16).padStart(2, '0')).join('');

// some servers send their thinking and the text as parts of one list.
const textOf = (content: unknown): string => typeof content === 'string' ? content
  : Array.isArray(content) ? content.map(part => part?.type === 'text' && typeof part.text === 'string' ? part.text : '').join('') : '';

const unsigned = { google: { thought_signature: 'skip_thought_signature_validator' } };

export const chat: Dialect = {
  path: '/chat/completions',

  headers: ({ key }): Record<string, string> => key ? { authorization: 'Bearer ' + key } : {},

  body: (setup, { id: session, system, tools, turns }) => ({
    model: setup.model.id,
    stream: true,
    stream_options: { include_usage: true },
    messages: [{ role: 'system', content: system }, ...sendable(turns).flatMap((turn): unknown[] => {
      if (turn.role === 'user') return [{ role: 'user', content: turn.text }];
      if (turn.role === 'results') return turn.results.map(({ id, name, text, failed }) => ({
        role: 'tool', ...setup.provider === 'gemini' ? { name } : {}, tool_call_id: id, content: failed ? 'Failed: ' + text : text,
      }));
      return nativeParts(turn, setup) ?? [{
        role: 'assistant', content: turn.text,
        ...turn.calls.length ? { tool_calls: turn.calls.map(({ id, name, text }, at) => ({
          ...setup.provider === 'gemini' && !at ? { extra_content: unsigned } : {},
          id, type: 'function', function: { name, arguments: text || '{}' },
        })) } : {},
      }];
    })],
    ...tools.length ? { tools: tools.map(({ name, description, inputSchema }) => ({ type: 'function', function: { name, description, parameters: inputSchema } })) } : {},
    ...setup.provider === 'llamacpp' && tools.length ? { parallel_tool_calls: true } : {},
    // the same session stays with the same server, that keeps its cache. only anthropic wants to be asked for one.
    ...setup.provider === 'openrouter' ? { session_id: session, ...setup.model.id.startsWith('anthropic/') ? { cache_control: { type: 'ephemeral' } } : {} } : {},
  }),

  reader(setup) {
    const message: Record<string, any> = {}, calls: any[] = [], current = new Map<number, any>();
    let usage: any, finish: string | null = null, thinks = false;
    return {
      take(event, show) {
        if (event.error) throw problemFrom(setup, event);
        usage = event.usage ?? usage;
        const choice = event.choices?.[0];
        if (!choice) return;
        const { tool_calls: pieces, ...rest } = choice.delta ?? {};
        merge(message, rest);
        const text = textOf(rest.content);
        if (text) show({ text });
        else if (!thinks && (rest.content || rest.reasoning || rest.reasoning_content || rest.reasoning_details?.length)) {
          thinks = true;
          show({ thinking: true });
        }
        for (const piece of pieces ?? []) {
          const place = piece.index ?? 0;
          let call = current.get(place);
          // some servers send every call with the same index.
          if (!call || (piece.id && call.id && piece.id !== call.id && piece.function?.name)) {
            call = {};
            current.set(place, call);
            calls.push(call);
            if (piece.function?.name) show({ call: piece.function.name });
          }
          merge(call, piece, ['id', 'type', 'name']);
        }
        finish = choice.finish_reason ?? finish;
      },

      end(): Answer | null {
        if (!finish) return null;
        const text = textOf(message.content);
        const answer = {
          reply: { role: 'assistant' as const, text, calls: [] },
          usage: usage && {
            input: usage.prompt_tokens ?? 0, cached: usage.prompt_tokens_details?.cached_tokens ?? 0, output: usage.completion_tokens ?? 0,
            ...typeof usage.cost === 'number' ? { cost: usage.cost } : {},
          },
        };
        if (message.refusal || finish === 'content_filter') return { ...answer, end: 'refused', refusal: { security: false, text: String(message.refusal ?? '') } };
        if (finish === 'length') return { ...answer, end: 'length' };
        for (const call of calls) {
          call.id ||= newId();
          call.type ||= 'function';
          call.function = { ...call.function, arguments: call.function?.arguments || '{}' };
        }
        const native = { from: origin(setup), parts: [{ role: 'assistant', ...message, content: message.content ?? '', ...calls.length ? { tool_calls: calls } : {} }] };
        return {
          ...answer, end: calls.length ? 'tools' : 'done',
          reply: { ...answer.reply, native, calls: calls.map(call => readCall(call.id, call.function.name ?? '', call.function.arguments)) },
        };
      },
    };
  },
};
