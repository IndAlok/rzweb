import { problemFrom } from './problems';
import { nativeParts, origin, readCall, sendable } from './turns';
import type { Answer, Dialect } from './types';

export const responses: Dialect = {
  path: '/responses',

  headers: ({ key }) => ({ authorization: 'Bearer ' + key }),

  body: (setup, { system, tools, turns }) => ({
    model: setup.model.id,
    stream: true,
    // otherwise openai keeps the conversation for a month.
    store: false,
    input: [{ role: 'developer', content: system }, ...sendable(turns).flatMap((turn): unknown[] => {
      if (turn.role === 'user') return [{ role: 'user', content: turn.text }];
      if (turn.role === 'results') return turn.results.map(({ id, text, failed }) =>
        ({ type: 'function_call_output', call_id: id, output: failed ? 'Failed: ' + text : text }));
      return nativeParts(turn, setup) ?? [
        ...turn.text.trim() ? [{ role: 'assistant', content: turn.text }] : [],
        ...turn.calls.map(({ id, name, text }) => ({ type: 'function_call', call_id: id, name, arguments: text || '{}' })),
      ];
    })],
    ...tools.length ? { tools: tools.map(({ name, description, inputSchema }) =>
      ({ type: 'function', name, description, strict: false, parameters: inputSchema })) } : {},
  }),

  reader(setup) {
    const items: any[] = [];
    let response: any, refusal = '';
    return {
      take(event, show) {
        switch (event.type) {
          case 'response.output_text.delta':
            show({ text: event.delta });
            break;
          case 'response.refusal.delta':
            refusal += event.delta;
            break;
          case 'response.output_item.added':
            if (event.item.type === 'function_call') show({ call: event.item.name });
            else if (event.item.type === 'reasoning') show({ thinking: true });
            break;
          case 'response.output_item.done':
            items[event.output_index] = event.item;
            break;
          case 'response.completed':
          case 'response.incomplete':
            response = event.response;
            break;
          case 'response.failed':
            throw problemFrom(setup, event.response);
          case 'error':
            throw problemFrom(setup, event.error ? event : { error: { code: event.code, message: event.message } });
        }
      },

      end(): Answer | null {
        if (!response) return null;
        const done = items.filter(Boolean);
        const { usage } = response, cut = response.incomplete_details?.reason;
        const answer = {
          reply: {
            role: 'assistant' as const, calls: [],
            text: done.flatMap(item => item.type === 'message' ? item.content ?? [] : []).map(part => part.type === 'output_text' ? part.text : '').join(''),
          },
          usage: usage && { input: usage.input_tokens ?? 0, cached: usage.input_tokens_details?.cached_tokens ?? 0, output: usage.output_tokens ?? 0 },
        };
        if (refusal || cut === 'content_filter') return { ...answer, end: 'refused', refusal: { security: false, text: refusal } };
        if (cut) return { ...answer, end: 'length' };
        const calls = done.filter(item => item.type === 'function_call').map(item => readCall(item.call_id, item.name, item.arguments));
        return { ...answer, reply: { ...answer.reply, calls, native: { from: origin(setup), parts: done } }, end: calls.length ? 'tools' : 'done' };
      },
    };
  },
};
