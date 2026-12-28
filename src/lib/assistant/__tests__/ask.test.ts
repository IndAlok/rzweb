import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { askModel, listModels, lookAtModel } from '../ask';
import { Problem } from '../problems';
import { smallContext } from '../providers';
import { beginSignIn, finishSignIn } from '../signIn';
import type { ProviderId, Setup } from '../types';
import * as streams from './streams';
import { conversation, question, setup } from './streams';

const CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.0.0 Safari/537.36';
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.3 Safari/605.1.15';
const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:162.0) Gecko/20100101 Firefox/162.0';

let fetched: ReturnType<typeof vi.fn>;
const on = (userAgent = CHROME, { onLine = true, state = '' } = {}) => vi.stubGlobal('navigator', {
  userAgent, onLine, permissions: { query: () => state ? Promise.resolve({ state }) : Promise.reject(new TypeError('unknown name')) },
});

beforeEach(() => {
  vi.useFakeTimers();
  on();
  vi.stubGlobal('location', { protocol: 'https:', origin: 'https://rzweb.example' });
  vi.stubGlobal('fetch', fetched = vi.fn());
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const stream = (text: string) => new Response(text, { headers: { 'content-type': 'text/event-stream' } });
const json = (body: unknown, status = 200, headers = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
const noNetwork = () => { throw new TypeError('Failed to fetch'); };

function ask(from: Setup, talk = conversation(question)) {
  const control = new AbortController(), waits: any[] = [], shown: any[] = [];
  const answer = askModel(from, talk, { signal: control.signal, show: piece => shown.push(piece), waiting: pause => waits.push(pause) });
  answer.catch(() => {});
  return { answer, waits, shown, stop: () => control.abort() };
}
async function problemOf(from: Setup): Promise<Problem> {
  const { answer } = ask(from);
  await vi.runAllTimersAsync();
  return answer.then(() => { throw new Error('an answer came'); }, error => { expect(error).toBeInstanceOf(Problem); return error; });
}

it('sends the question to the provider only, without cookies or the address of the page', async () => {
  for (const [provider, url, text] of [
    ['anthropic', 'https://api.anthropic.com/v1/messages', streams.anthropicText], ['openai', 'https://api.openai.com/v1/responses', streams.responsesTools],
    ['gemini', 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', streams.chatText], ['ollama', 'http://localhost:11434/v1/chat/completions', streams.chatText],
  ] as [ProviderId, string, string][]) {
    fetched.mockResolvedValueOnce(stream(text));
    expect((await ask(setup(provider)).answer).reply.text).toMatch(/^I/);
    expect(fetched).toHaveBeenLastCalledWith(url, expect.objectContaining({ method: 'POST', redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' }));
  }
});

it.each([
  ['anthropic', 401, { type: 'error', error: { type: 'authentication_error', message: 'invalid key-123' } }, 'key', /^Anthropic does not accept this key/],
  ['anthropic', 400, { error: { type: 'invalid_request_error', message: 'This API key is not scoped to a workspace' } }, 'key', /id of a workspace/],
  ['anthropic', 401, { error: { type: 'authentication_error', message: 'CORS requests are not allowed for this Organization' } }, 'key', /organization does not allow/],
  ['anthropic', 402, { error: { type: 'billing_error', message: 'x' } }, 'credit', /no credit left at Anthropic/],
  ['anthropic', 400, { error: { type: 'invalid_request_error', message: 'Your credit balance is too low to use the API' } }, 'credit', /no credit/],
  ['anthropic', 429, { error: { type: 'rate_limit_error', message: 'x', details: { error_code: 'enforced_spend_limit_reached' } } }, 'credit', /no credit/],
  ['anthropic', 400, { error: { type: 'invalid_request_error', message: 'prompt is too long: 208310 tokens > 200000 maximum' } }, 'long', /Start a new one/],
  ['openai', 401, { error: { message: 'Incorrect API key provided', code: 'invalid_api_key' } }, 'key', /OpenAI/],
  ['openai', 429, { error: { message: 'x', type: 'x', code: 'credit_balance_exhausted' } }, 'credit', /OpenAI/],
  ['openai', 429, { error: { message: 'x', code: 'api_key_spend_limit_exceeded' } }, 'credit', /OpenAI/],
  ['openai', 400, { error: { message: 'x', code: 'context_length_exceeded' } }, 'long', /too long/],
  ['openai', 400, { error: { message: 'x', code: 'cyber_policy' } }, 'refused', /security topics/],
  ['openrouter', 402, { error: { code: 402, message: 'x', metadata: { limit_source: 'openrouter_key_limit' } } }, 'credit', /OpenRouter/],
  ['openrouter', 403, { error: { code: 403, message: 'x', metadata: { error_type: 'refusal' } } }, 'refused', /declined/],
  ['gemini', 400, [{ error: { code: 400, message: 'API key not valid.', status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }], 'key', /Google Gemini/],
  ['gemini', 402, { error: { code: 402, message: 'x', status: 'RESOURCE_EXHAUSTED' } }, 'credit', /Google Gemini/],
  ['gemini', 500, { error: { code: 500, message: 'Your input context is too long', status: 'INTERNAL' } }, 'long', /too long/],
  ['llamacpp', 400, { error: { code: 400, message: 'x', type: 'exceed_context_size_error', n_ctx: 4096 } }, 'long', /too long/],
  ['vllm', 401, { error: 'Unauthorized' }, 'key', /vLLM/],
  ['vllm', 400, { error: { message: "This model's maximum context length is 8192 tokens.", code: 400 } }, 'long', /too long/],
  ['vllm', 400, { error: { message: '"auto" tool choice requires --enable-auto-tool-choice and --tool-call-parser to be set' } }, 'model', /without tools/],
  ['ollama', 400, { error: { message: 'model-a does not support tools' } }, 'model', /cannot use tools/],
  ['ollama', 404, { error: { message: 'model "model-a" not found' } }, 'model', /does not know the model/],
  ['other', 404, '<html>not here</html>', 'model', /no model server at/],
  ['ollama', 500, { error: 'out of memory' }, 'other', /error 500/],
] as [ProviderId, number, unknown, string, RegExp][])('%s %i: %j', async (provider, status, body, kind, message) => {
  fetched.mockImplementation(async () => json(body, status));
  const problem = await problemOf(setup(provider, 'model-a', provider === 'other' ? { address: 'http://localhost:9/v1' } : {}));
  expect([problem.kind, problem.message]).toEqual([kind, expect.stringMatching(message)]);
  expect(problem.detail ?? '').not.toMatch(/key-123|<html/);
  expect(fetched).toHaveBeenCalledTimes(1);
});

it('waits as long as the provider says and asks again', async () => {
  for (const headers of [{ 'retry-after': '20' }, { 'retry-after-ms': '20000', 'retry-after': '99' }, { 'x-ratelimit-reset': String(Date.now() + 20_000) }]) {
    vi.setSystemTime(Date.now());
    fetched.mockReset().mockResolvedValueOnce(json({ error: { message: 'slow', type: 'rate_limit_error' } }, 429, headers)).mockResolvedValueOnce(stream(streams.chatText));
    const { answer, waits } = ask(setup('openrouter'));
    const start = Date.now();
    await vi.advanceTimersByTimeAsync(0);
    expect(waits).toEqual([{ until: start + 20_000, problem: expect.objectContaining({ kind: 'busy', message: 'Too many questions at OpenRouter. It takes the next one in 20 seconds.' }) }]);
    await vi.advanceTimersByTimeAsync(19_000);
    expect(fetched).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect((await answer).reply.text).toBe('It prints.');
    expect(waits[1]).toBeNull();
    vi.setSystemTime(start);
  }
});

it('backs off without a time, gives up after six tries, and does not wait for an hour', async () => {
  fetched.mockImplementation(async () => json({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, 529));
  expect(await problemOf(setup('anthropic'))).toMatchObject({ kind: 'overloaded', message: 'Anthropic cannot answer right now. Try again in a few minutes.' });
  expect(fetched).toHaveBeenCalledTimes(6);
  fetched.mockReset().mockImplementation(async () => json({}, 429, { 'retry-after': '7200' }));
  expect((await problemOf(setup('openrouter'))).message).toBe('Too many questions at OpenRouter. It takes the next one in 2 hours.');
  fetched.mockImplementation(async () => json({}, 429, { 'x-should-retry': 'false' }));
  await problemOf(setup('openrouter'));
  expect(fetched).toHaveBeenCalledTimes(2);
});

it('an error in the stream counts, and is asked again only when nothing of the answer was seen', async () => {
  fetched.mockResolvedValueOnce(stream(streams.anthropicOverloaded)).mockResolvedValueOnce(stream(streams.anthropicText));
  const { answer, waits } = ask(setup('anthropic'));
  await vi.runAllTimersAsync();
  expect((await answer).reply.text).toBe('It prints.');
  expect(waits).toHaveLength(2);
  fetched.mockReset().mockImplementation(async () => stream(streams.openrouterError));
  expect(await problemOf(setup('openrouter'))).toMatchObject({ kind: 'overloaded', detail: 'Provider disconnected unexpectedly' });
  fetched.mockReset().mockImplementation(async () => stream(streams.anthropicText.slice(0, -40)));
  expect(await problemOf(setup('anthropic'))).toMatchObject({ kind: 'broken', message: 'The answer of Anthropic broke off. Ask again.' });
  expect(fetched).toHaveBeenCalledTimes(1);
  fetched.mockReset().mockImplementation(async () => json('<html>home page</html>'));
  expect((await problemOf(setup('ollama'))).message).toMatch(/does not answer like a model server/);
});

it('asks once more without earlier thinking when it is not taken back', async () => {
  const thought = { role: 'assistant' as const, text: 'Yes.', calls: [], native: { from: 'anthropic https://api.anthropic.com', parts: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: 'Yes.' }] } };
  fetched.mockResolvedValueOnce(json({ error: { type: 'invalid_request_error', message: 'messages.1.content.0: thinking block is bound to a different conversation' } }, 400)).mockResolvedValueOnce(stream(streams.anthropicText));
  expect((await ask(setup('anthropic'), conversation(question, thought, question)).answer).forgotThinking).toBe(true);
  const bodies = fetched.mock.calls.map(([, init]) => JSON.parse(init.body).messages[1].content.map((part: any) => part.type));
  expect(bodies).toEqual([['thinking', 'text'], ['text']]);
});

it('stops at once: before the answer, in the middle of it, and in a pause', async () => {
  const pending = (init: RequestInit) => new Promise((_, stop) => init.signal!.addEventListener('abort', () => stop(new DOMException('x', 'AbortError'))));
  fetched.mockImplementationOnce((_, init) => pending(init));
  const before = ask(setup('anthropic'));
  before.stop();
  await expect(before.answer).rejects.toMatchObject({ name: 'AbortError' });

  let cancelled = false;
  fetched.mockImplementationOnce(async (_, init: RequestInit) => new Response(new ReadableStream({
    start(control) {
      control.enqueue(new TextEncoder().encode(streams.chatText.slice(0, streams.chatText.indexOf('\n\n') + 2)));
      init.signal!.addEventListener('abort', () => { cancelled = true; control.error(new DOMException('x', 'AbortError')); });
    },
  })));
  const middle = ask(setup('openrouter'));
  await vi.advanceTimersByTimeAsync(0);
  expect(middle.shown).toEqual([{ text: 'It prints.' }]);
  middle.stop();
  await expect(middle.answer).rejects.toMatchObject({ name: 'AbortError' });
  expect(cancelled).toBe(true);

  fetched.mockImplementation(async () => json({}, 429));
  const pause = ask(setup('openrouter'));
  await vi.advanceTimersByTimeAsync(0);
  pause.stop();
  await expect(pause.answer).rejects.toMatchObject({ name: 'AbortError' });
  expect(pause.waits[pause.waits.length - 1]).toBeNull();
});

it('gives up on a provider that is silent for five minutes, but not on an own server', async () => {
  fetched.mockImplementation((_, init: RequestInit) => new Promise((_, stop) => init.signal!.addEventListener('abort', () => stop(new DOMException('x', 'AbortError')))));
  expect((await problemOf(setup('openai'))).message).toBe('OpenAI has sent nothing for five minutes. Ask again.');
  const own = ask(setup('ollama'));
  let settled = false;
  own.answer.catch(() => { settled = true; });
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(settled).toBe(false);
  own.stop();
});

it('says why nothing came back, as far as a page can know', async () => {
  fetched.mockImplementation(noNetwork);
  expect((await problemOf(setup('openai'))).message).toMatch(/^OpenAI could not be reached.*blocker.*api\.openai\.com/);
  expect((await problemOf(setup('ollama'))).message).toBe('Nothing came back from http://localhost:11434. Check that Ollama runs there and lets this page in: set OLLAMA_ORIGINS=https://rzweb.example and restart Ollama.');
  expect((await problemOf(setup('lmstudio'))).message).toContain('Enable CORS');
  expect((await problemOf(setup('llamacpp'))).message).toMatch(/localhost:9931.*--cors-origins https:\/\/rzweb\.example/);
  expect((await problemOf(setup('vllm'))).message).toMatch(/--allowed-origins '\["https:\/\/rzweb\.example"\]'.*wrong key/);
  on(CHROME, { state: 'denied' });
  expect((await problemOf(setup('ollama'))).message).toMatch(/does not let the page reach http:\/\/localhost:11434\. Allow it/);
  on(CHROME, { onLine: false });
  expect((await problemOf(setup('anthropic'))).kind).toBe('offline');
  expect((await problemOf(setup('ollama'))).kind).toBe('unreachable');
});

it('says before sending what this browser cannot do', async () => {
  on(SAFARI);
  expect((await problemOf(setup('ollama'))).message).toMatch(/^This browser does not let the page reach http:\/\/localhost:11434\. Use Chrome or Edge/);
  on(FIREFOX);
  expect((await problemOf(setup('other', 'm', { address: 'http://192.168.1.5:8080/v1' }))).message).toMatch(/https address/);
  expect((await problemOf(setup('other', 'm', { address: 'localhost' }))).message).toMatch(/begins? with http/);
  expect((await problemOf(setup('openai', 'm', { key: 'key\u2014123' }))).kind).toBe('key');
  expect(fetched).not.toHaveBeenCalled();
  fetched.mockImplementation(async () => stream(streams.chatText));
  await ask(setup('ollama')).answer;
  on(CHROME);
  await ask(setup('other', 'm', { address: 'http://192.168.1.5:8080/v1' })).answer;
  expect(fetched.mock.calls.map(([, init]) => init.targetAddressSpace)).toEqual([undefined, 'local']);
});

it('takes the models from the list of the provider', async () => {
  const signal = new AbortController().signal;
  const list = (provider: ProviderId, ...bodies: unknown[]) => {
    for (const body of bodies) fetched.mockResolvedValueOnce(json(body));
    return listModels(setup(provider), signal);
  };
  expect(await list('anthropic', { data: [{ id: 'a', display_name: 'A', max_input_tokens: 200000, max_tokens: 64000 }] })).toEqual([{ id: 'a', name: 'A', context: 200000, largestAnswer: 64000, tools: true }]);
  expect(await list('openai', { data: [{ id: 'old', created: 1 }, { id: 'new', created: 2 }] })).toEqual([{ id: 'new', name: 'new' }, { id: 'old', name: 'old' }]);
  expect(await list('openrouter', { data: [{ id: 'x/a', name: 'A', context_length: 9000, supported_parameters: ['tools'] }, { id: 'x/b', supported_parameters: [] }] })).toEqual([{ id: 'x/a', name: 'A', context: 9000, tools: true }]);
  expect(await list('gemini', { models: [{ name: 'models/g', displayName: 'G', inputTokenLimit: 1000000, supportedGenerationMethods: ['generateContent'] }, { name: 'models/e', supportedGenerationMethods: ['embedContent'] }] })).toEqual([{ id: 'g', name: 'G', context: 1000000 }]);
  expect(fetched).toHaveBeenLastCalledWith('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', expect.objectContaining({ headers: { 'x-goog-api-key': 'key-123' } }));
  expect(await list('llamacpp', { data: [{ id: 'l', meta: { n_ctx: 8192 } }] })).toEqual([{ id: 'l', name: 'l', context: 8192 }]);
  expect(await list('vllm', { data: [{ id: 'v', max_model_len: 32768 }] })).toEqual([{ id: 'v', name: 'v', context: 32768 }]);
  expect(await list('lmstudio', { data: [{ id: 'q' }, { id: 'e' }] }, { models: [
    { key: 'q', display_name: 'Q', type: 'llm', loaded_instances: [{ id: 'q', config: { context_length: 4096 } }], capabilities: { trained_for_tool_use: true } }, { key: 'e', type: 'embedding' },
  ] })).toEqual([{ id: 'q', name: 'Q', context: 4096, tools: true }]);
  await expect(list('ollama', { hello: 1 })).rejects.toThrow(/does not answer like a model server/);

  fetched.mockResolvedValueOnce(json({ capabilities: ['completion', 'tools'] })).mockResolvedValueOnce(json({ models: [{ model: 'model-a', context_length: 4096 }] }));
  const model = await lookAtModel(setup('ollama'), signal);
  expect(model).toMatchObject({ tools: true, context: 4096 });
  expect(smallContext({ ...setup('ollama'), model })).toBe('model-a has room for 4,096 tokens only. A conversation with tools needs at least 16,000. Set OLLAMA_CONTEXT_LENGTH=64000 and restart Ollama.');
  expect(smallContext(setup('ollama'))).toBeNull();
});

it('takes nothing from a strange server that the page could not show', async () => {
  fetched.mockResolvedValueOnce(json({ data: [null, 'text', { id: 7 }, { id: 'model-a', name: { a: 1 } }, {}] }));
  expect(await listModels(setup('other', 'model-a', { address: 'http://localhost:9/v1' }), new AbortController().signal)).toEqual([{ id: 'model-a', name: 'model-a', context: undefined }]);
  fetched.mockResolvedValueOnce(stream('data: ' + JSON.stringify({
    choices: [{ index: 0, delta: { content: 'I', tool_calls: [{ index: 0, id: 5, function: { name: 'functions', arguments: { filter: 'main' } } }] }, finish_reason: 'tool_calls' }],
    usage: { prompt_tokens: '12', completion_tokens: { a: 1 }, cost: 'free' },
  }) + '\n\n'));
  expect(await ask(setup('other', 'model-a', { address: 'http://localhost:9/v1' })).answer).toMatchObject({ usage: { input: 0, cached: 0, output: 0 }, reply: { calls: [{ id: '5', name: 'functions', text: '{"filter":"main"}', args: { filter: 'main' } }] } });
});

it('signs in at openrouter without a pasted key', async () => {
  const signal = new AbortController().signal, begun = await beginSignIn('https://rzweb.example/signed-in', 5);
  expect(new URL(begun.url).searchParams.get('state')).toBe(begun.state);
  const query = new URL(begun.url).searchParams;
  expect(query.get('code_challenge')).toBe(createHash('sha256').update(begun.verifier).digest('base64url'));
  expect([query.get('callback_url'), query.get('code_challenge_method'), query.get('limit')]).toEqual(['https://rzweb.example/signed-in', 'S256', '5']);
  fetched.mockResolvedValueOnce(json({ key: 'given-key' }));
  expect(await finishSignIn(begun, 'code-1', signal)).toBe('given-key');
  expect(JSON.parse(fetched.mock.calls[0][1].body)).toEqual({ code: 'code-1', code_verifier: begun.verifier, code_challenge_method: 'S256' });
  await expect(finishSignIn(begun, null, signal)).rejects.toThrow(/did not finish/);
  fetched.mockResolvedValueOnce(json({ error: 'used' }, 403));
  await expect(finishSignIn(begun, 'code-1', signal)).rejects.toThrow(/gave no key/);
  fetched.mockImplementationOnce(noNetwork);
  await expect(finishSignIn(begun, 'code-1', signal)).rejects.toThrow(/could not be reached/);
});
