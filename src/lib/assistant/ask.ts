import { readerOf } from '../../../mcp/src/answerReader';
import { anthropic } from './anthropic';
import { chat } from './chat';
import { cannotAsk, Problem, problemFrom, unreachable } from './problems';
import { called, isLoopback, providers } from './providers';
import { responses } from './responses';
import { eventReader } from './stream';
import { withoutThinking } from './turns';
import type { Answer, Conversation, Dialect, Model, Piece, ProviderId, Setup, Show } from './types';

const dialects: Partial<Record<ProviderId, Dialect>> = { anthropic, openai: responses };
const dialectOf = ({ provider }: Setup) => dialects[provider] ?? chat;

const ATTEMPTS = 6;
const LONGEST_WAIT = 5 * 60_000;
// an own server can read a long question for longer than that before its first word.
const SILENCE = 5 * 60_000;

const stopped = () => new DOMException('Stopped', 'AbortError');

function pause(wait: number, signal: AbortSignal): Promise<void> {
  return new Promise((done, stop) => {
    if (signal.aborted) return stop(stopped());
    const end = () => { clearTimeout(timer); stop(stopped()); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', end); done(); }, wait);
    signal.addEventListener('abort', end, { once: true });
  });
}

// sends one request and reads its answer. bytes gets each part of it, without it the answer is json.
async function send(setup: Setup, url: string, init: RequestInit, signal: AbortSignal, bytes?: (part: Uint8Array) => void): Promise<any> {
  const cannot = cannotAsk(setup);
  if (cannot) throw cannot;
  if (signal.aborted) throw stopped();
  const control = new AbortController(), stop = () => control.abort();
  let silent = false, timer: ReturnType<typeof setTimeout> | undefined, answered = false;
  const heard = () => {
    clearTimeout(timer);
    if (!providers[setup.provider].own) timer = setTimeout(() => { silent = true; stop(); }, SILENCE);
  };
  signal.addEventListener('abort', stop);
  try {
    heard();
    const own = location.protocol === 'https:' && url.startsWith('http:') && !isLoopback(url) ? { targetAddressSpace: 'local' } : {};
    const response = await fetch(url, { ...init, ...own, signal: control.signal, redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
    answered = true;
    if (!response.ok) {
      const text = await response.text();
      let body: unknown = text;
      try { body = JSON.parse(text); } catch { /* a proxy answers with a page of its own. */ if (/^\s*</.test(text)) body = null; }
      throw problemFrom(setup, body, response);
    }
    if (!bytes) return await response.json().catch(error => {
      if (error instanceof SyntaxError) throw strange(setup);
      throw error;
    });
    const reader = readerOf(response)!;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        heard();
        bytes(value);
      }
    } catch (error) {
      void reader.cancel().catch(() => {});
      throw error;
    }
  } catch (error) {
    if (signal.aborted) throw stopped();
    if (silent) throw new Problem('broken', `${called(setup)} has sent nothing for five minutes. Ask again.`);
    if (error instanceof Problem) throw error;
    // fetch and the reader give a type error for everything that goes wrong on the way.
    if (error instanceof TypeError) throw answered ? broken(setup) : await unreachable(setup);
    throw error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}

const broken = (setup: Setup) => new Problem('broken', `The answer of ${called(setup)} broke off. Ask again.`, { again: true });
const strange = (setup: Setup) => new Problem('other', `${setup.address} does not answer like a model server. Check the address in the assistant settings.`);

async function once(setup: Setup, conversation: Conversation, signal: AbortSignal, show: Show): Promise<Answer> {
  const dialect = dialectOf(setup), reader = dialect.reader(setup);
  let events = 0;
  await send(setup, setup.address + dialect.path, {
    method: 'POST', headers: { 'content-type': 'application/json', ...dialect.headers(setup) }, body: JSON.stringify(dialect.body(setup, conversation)),
  }, signal, eventReader(data => {
    if (data.trim() === '[DONE]') return;
    let event: unknown;
    try { event = JSON.parse(data); } catch { throw strange(setup); }
    events++;
    reader.take(event, show);
  }));
  const answer = reader.end();
  if (!answer) throw events ? broken(setup) : strange(setup);
  const { usage } = answer;
  return usage ? { ...answer, usage: { ...usage, input: count(usage.input) ?? 0, cached: count(usage.cached) ?? 0, output: count(usage.output) ?? 0 } } : answer;
}

// the provider wants a pause: until when, and why.
export interface Pause { until: number; problem: Problem }

export interface Asking {
  signal: AbortSignal;
  show: Show;
  // null when the pause is over.
  waiting(pause: Pause | null): void;
}

// one answer of the model. asks again by itself as long as nothing of the answer was seen.
export async function askModel(setup: Setup, conversation: Conversation, { signal, show, waiting }: Asking): Promise<Answer> {
  let asked = conversation, seen = false;
  const watched = (piece: Piece) => { seen = true; show(piece); };
  for (let attempt = 1; ; attempt++) {
    try {
      const answer = await once(setup, asked, signal, watched);
      return asked === conversation ? answer : { ...answer, forgotThinking: true };
    } catch (error) {
      if (!(error instanceof Problem) || seen) throw error;
      if (error.kind === 'thinking' && asked === conversation) {
        asked = { ...conversation, turns: withoutThinking(conversation.turns) };
        continue;
      }
      const wait = error.wait ?? Math.min(1000 * 2 ** (attempt - 1), 30_000) * (1 + Math.random() / 4);
      if (!error.again || attempt >= ATTEMPTS || wait > LONGEST_WAIT) throw error;
      waiting({ until: Date.now() + wait, problem: error });
      try { await pause(wait, signal); } finally { waiting(null); }
    }
  }
}

const count = (value: unknown) => typeof value === 'number' && value > 0 ? value : undefined;

// the models of the provider that can answer in a conversation, as far as it tells.
export const listModels = async (setup: Omit<Setup, 'model'>, signal: AbortSignal): Promise<Model[]> =>
  (await readModels(setup, signal)).filter(({ id }) => id && typeof id === 'string').map(model => ({ ...model, name: String(model.name) }));

async function readModels(setup: Omit<Setup, 'model'>, signal: AbortSignal): Promise<Model[]> {
  const asking: Setup = { ...setup, model: { id: '', name: '' } };
  const { address, key, provider } = setup;
  const get = (url: string, headers = dialectOf(asking).headers(asking)) => send(asking, url, { headers }, signal);
  const rows = (value: unknown): any[] => {
    if (!Array.isArray(value)) throw strange(asking);
    return value.filter(row => row && typeof row === 'object');
  };
  if (provider === 'anthropic') return rows((await get(address + '/v1/models?limit=1000')).data).map(row =>
    ({ id: row.id, name: row.display_name ?? row.id, context: count(row.max_input_tokens), largestAnswer: count(row.max_tokens), tools: true }));
  if (provider === 'openrouter') return rows((await get(address + '/models/user')).data).filter(row => row.supported_parameters?.includes('tools')).map(row =>
    ({ id: row.id, name: row.name ?? row.id, context: count(row.top_provider?.context_length) ?? count(row.context_length), tools: true }));
  // only its own list tells the context and what a model is for.
  if (provider === 'gemini') return rows((await get(address.replace(/\/openai$/, '') + '/models?pageSize=1000', { 'x-goog-api-key': key })).models)
    .filter(row => row.supportedGenerationMethods?.includes('generateContent')).map(row => {
      const id = String(row.name).replace(/^models\//, '');
      return { id, name: row.displayName ?? id, context: count(row.inputTokenLimit) };
    });
  const listed = rows((await get(address + '/models')).data);
  if (provider === 'openai') return [...listed].sort((a, b) => (b.created ?? 0) - (a.created ?? 0)).map(row => ({ id: row.id, name: row.id }));
  if (provider === 'lmstudio') {
    const own = rows((await get(new URL('/api/v1/models', address).href)).models);
    return listed.flatMap(row => {
      const about = own.find(model => model.key === row.id || model.loaded_instances?.some((loaded: any) => loaded.id === row.id));
      if (about?.type === 'embedding') return [];
      const loaded = about?.loaded_instances?.find((instance: any) => instance.id === row.id) ?? about?.loaded_instances?.[0];
      return [{ id: row.id, name: about?.display_name ?? row.id, context: count(loaded?.config?.context_length), tools: about?.capabilities?.trained_for_tool_use }];
    });
  }
  return listed.map(row => ({
    id: row.id, name: row.id, context: count(row.meta?.n_ctx) ?? count(row.context_length) ?? count(row.max_model_len),
  }));
}

// what a server on the own computer tells about one model only. ollama knows the context of a model once it runs.
export async function lookAtModel(setup: Setup, signal: AbortSignal): Promise<Model> {
  const { model, address, provider } = setup, headers = chat.headers(setup), at = (path: string) => new URL(path, address).href;
  if (provider === 'ollama') {
    const about = await send(setup, at('/api/show'), { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ model: model.id }) }, signal);
    const running = await send(setup, at('/api/ps'), { headers }, signal);
    return { ...model, tools: about.capabilities?.includes('tools'), context: count(running.models?.find((row: any) => row.model === model.id || row.name === model.id)?.context_length) };
  }
  if (provider === 'llamacpp') return { ...model, tools: (await send(setup, at('/props'), { headers }, signal)).chat_template_caps?.supports_tools };
  return model;
}
