import type { Reply, Setup, ToolCall, Turn } from './types';

export function readCall(id: unknown, tool: unknown, given: unknown): ToolCall {
  // some servers send the arguments as an object.
  const name = String(tool), text = typeof given === 'string' ? given : JSON.stringify(given) ?? '';
  try {
    const args: unknown = JSON.parse(text || '{}');
    if (args && typeof args === 'object' && !Array.isArray(args)) return { id: String(id), name, text, args: args as Record<string, unknown> };
  } catch { /* the model gets told that its arguments cannot be read. */ }
  return { id: String(id), name, text };
}

// anthropic reads the thinking of its other models, the rest only their own.
export const origin = ({ provider, address, model }: Setup) => [provider, address, ...provider === 'anthropic' ? [] : [model.id]].join(' ');

export const nativeParts = (reply: Reply, setup: Setup) => reply.native?.from === origin(setup) ? reply.native.parts : null;

// what every provider takes: no empty answers, one question at a time, a result for each call.
export function sendable(turns: Turn[]): Turn[] {
  const out: Turn[] = [];
  turns.forEach((turn, at) => {
    const last = out[out.length - 1];
    if (turn.role === 'user') {
      if (last?.role === 'user') out[out.length - 1] = { role: 'user', text: last.text + '\n\n' + turn.text };
      else out.push(turn);
    } else if (turn.role === 'assistant') {
      if (!turn.text.trim() && !turn.calls.length) return;
      out.push(turn);
      const next = turns[at + 1];
      if (turn.calls.length) out.push({ role: 'results', results: turn.calls.map(({ id, name }) =>
        (next?.role === 'results' && next.results.find(result => result.id === id)) || { id, name, text: 'Stopped before it ran.', failed: true }) });
    }
  });
  return out;
}

const isThinking = (part: any) => part?.type === 'thinking' || part?.type === 'redacted_thinking';

export const withoutThinking = (turns: Turn[]): Turn[] => turns.map(turn => turn.role === 'assistant' && turn.native?.parts.some(isThinking)
  ? { ...turn, native: { ...turn.native, parts: turn.native.parts.filter(part => !isThinking(part)) } } : turn);
