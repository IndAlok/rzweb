import { called, isLoopback, providers } from './providers';
import type { Setup } from './types';

export type Trouble = 'key' | 'credit' | 'busy' | 'overloaded' | 'long' | 'refused' | 'model' | 'thinking' | 'offline' | 'unreachable' | 'broken' | 'other';

// message says what happened and what to do, detail is what the provider wrote.
export class Problem extends Error {
  readonly detail?: string;
  // milliseconds until the provider takes the next question, when it told.
  readonly wait?: number;
  // the same question can work a little later.
  readonly again: boolean;
  constructor(readonly kind: Trouble, message: string, more: { detail?: string; wait?: number; again?: boolean } = {}) {
    super(message);
    this.name = 'Problem';
    this.detail = more.detail || undefined;
    this.wait = more.wait;
    this.again = more.again ?? false;
  }
}

// the single words in an error: type, code, status, reason, wherever a provider puts them.
function wordsOf(value: unknown, depth = 0): string[] {
  if (typeof value === 'string') return /^[\w.]+$/.test(value) ? [value] : [];
  if (!value || typeof value !== 'object' || depth > 3) return [];
  return Object.values(value).flatMap(inner => wordsOf(inner, depth + 1));
}

const statusOf: Record<string, number> = {
  overloaded_error: 529, server_is_overloaded: 503, slow_down: 429, rate_limit_error: 429, rate_limit_exceeded: 429,
  api_error: 500, server_error: 500, authentication_error: 401, billing_error: 402,
};

function waitOf(headers?: Headers): number | undefined {
  const exact = headers?.get('retry-after-ms'), after = headers?.get('retry-after'), reset = headers?.get('x-ratelimit-reset');
  if (exact && Number(exact) >= 0) return Number(exact);
  if (after) {
    const wait = /^[\d.]+$/.test(after.trim()) ? Number(after) * 1000 : Date.parse(after) - Date.now();
    if (Number.isFinite(wait)) return Math.max(wait, 0);
  }
  return reset && Number(reset) > Date.now() ? Number(reset) - Date.now() : undefined;
}

function spoken(wait: number): string {
  const seconds = Math.ceil(wait / 1000), minutes = Math.ceil(seconds / 60), hours = Math.ceil(minutes / 60);
  const [count, unit] = seconds < 90 ? [seconds, 'second'] : minutes < 90 ? [minutes, 'minute'] : [hours, 'hour'];
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

// an error answer, or an error in the middle of a stream, which has no status of its own.
export function problemFrom(setup: Setup, body: unknown, response?: Response): Problem {
  const whole: any = Array.isArray(body) ? body[0] : body;
  const error = whole?.error ?? whole;
  const words = wordsOf(error), has = (...names: string[]) => names.some(name => words.includes(name));
  const text = String((typeof error === 'string' ? error : error?.message) ?? '');
  // some providers repeat the key in the text.
  const detail = (setup.key ? text.split(setup.key).join('…') : text).trim().slice(0, 1000);
  const status = response?.status ?? (typeof error?.code === 'number' ? error.code : words.map(word => statusOf[word]).find(Boolean) ?? 0);
  const who = called(setup), own = providers[setup.provider].own;

  if (has('cyber_policy', 'bio_policy', 'content_policy_violation', 'misalignment_policy_violation') || (status === 403 && has('refusal')))
    return new Problem('refused', has('cyber_policy') ? `${who} stopped this answer, because its rules for security topics do not allow it.` : `${who} declined this question.`, { detail });
  if (/bound to a different conversation/.test(text)) return new Problem('thinking', `${who} did not take its earlier thinking back.`, { detail });
  if (/^CORS requests are not allowed for this Organization/.test(text))
    return new Problem('key', 'This Anthropic organization does not allow questions from a browser, and no setting changes that. Use a key of another organization.', { detail });
  if (/not scoped to a workspace/.test(text))
    return new Problem('key', 'This key belongs to the whole organization. Enter the id of a workspace in the assistant settings, or use the key of a workspace.', { detail });
  if ((status === 402 && !has('openrouter_in_flight_budget')) || has('insufficient_quota', 'credit_balance_exhausted', 'enforced_spend_limit_reached')
    || words.some(word => word.endsWith('_spend_limit_exceeded')) || /credit balance is too low|reached your specified API usage limits/.test(text))
    return new Problem('credit', `There is no credit left at ${who}, or this key has reached its limit. Add credit there or use another key.`, { detail });
  if (status === 401 || has('API_KEY_INVALID') || /API key not valid/.test(text)) return new Problem('key', setup.key
    ? `${who} does not accept this key. Check it in the assistant settings.` : `${who} asks for a key. Enter it in the assistant settings.`, { detail });
  if (status === 403) return new Problem('key', `This key is not allowed to do that at ${who}. Check its rights there, or choose another model.`, { detail });
  if (status === 413 || has('context_length_exceeded', 'exceed_context_size_error') || /prompt is too long|input context is too long|maximum context length|^Input length/i.test(text))
    return new Problem('long', 'This conversation is too long for the model. Start a new one, or choose a model with a larger context.', { detail });
  if (/enable-auto-tool-choice/.test(text))
    return new Problem('model', 'vLLM runs without tools. Start it with --enable-auto-tool-choice and the --tool-call-parser of the model.', { detail });
  if (/does not support tools/.test(text)) return new Problem('model', `${setup.model.name} cannot use tools. Choose another model in the assistant settings.`, { detail });

  const wait = waitOf(response?.headers), again = response?.headers.get('x-should-retry') !== 'false';
  const next = wait === undefined ? 'Try again in a few minutes.' : `It takes the next one in ${spoken(wait)}.`;
  if (status === 429 || status === 402) return new Problem('busy', `Too many questions at ${who}. ${next}`, { detail, wait, again });
  if ([502, 503, 504, 529].includes(status) || (status === 500 && !own))
    return new Problem('overloaded', `${who} cannot answer right now. ${wait === undefined ? next : `Try again in ${spoken(wait)}.`}`, { detail, wait, again });
  if (status === 404 && setup.provider === 'other' && !setup.model.id)
    return new Problem('model', `${setup.address} has no list of models. Check the address, most end with /v1, or type the name of the model.`, { detail });
  if (status === 404) return new Problem('model', !own || /model/i.test(text)
    ? `${who} does not know the model ${setup.model.name}. Choose another one in the assistant settings.`
    : `There is no model server at ${setup.address}. Check the address, most end with /v1.`, { detail });
  return new Problem('other', `${who} could not work with this question${status ? ` (error ${status})` : ''}.`, { detail });
}

// safari, and every browser on an iphone.
const isWebKit = () => /AppleWebKit/.test(navigator.userAgent) && !/Chrome\/|Chromium\//.test(navigator.userAgent);
const isChromium = () => /Chrome\/|Chromium\//.test(navigator.userAgent);

// what can be said before anything is sent.
export function cannotAsk(setup: Pick<Setup, 'address' | 'key'>): Problem | null {
  let url: URL;
  try { url = new URL(setup.address); } catch { return new Problem('unreachable', 'The address of the model server is not complete. It begins with http:// or https://.'); }
  if (!/^https?:$/.test(url.protocol)) return new Problem('unreachable', 'The address of the model server has to begin with http:// or https://.');
  if (!/^[\x21-\x7e]*$/.test(setup.key)) return new Problem('key', 'This key holds a character that no key has. Copy it again.');
  if (location.protocol === 'https:' && url.protocol === 'http:' && (isWebKit() || (!isLoopback(setup.address) && !isChromium())))
    return new Problem('unreachable', `This browser does not let the page reach ${url.origin}. Use Chrome or Edge, or give the server an https address.`);
  return null;
}

async function permission(name: string): Promise<PermissionState | null> {
  try { return (await navigator.permissions.query({ name: name as PermissionName })).state; } catch { return null; }
}

// a browser does not tell the page why nothing came back.
export async function unreachable(setup: Setup): Promise<Problem> {
  const { own } = providers[setup.provider], { protocol, host, origin } = new URL(setup.address), who = called(setup);
  const outside = !own || (setup.provider === 'other' && protocol === 'https:');
  if (outside && !navigator.onLine) return new Problem('offline', 'This device is not connected to the internet.', { again: false });
  if (!own) return new Problem('unreachable', `${who} could not be reached. Check the connection, and whether a blocker or a firewall holds back ${host}.`);
  const state = outside ? null : await permission(isLoopback(setup.address) ? 'loopback-network' : 'local-network');
  if (state === 'denied') return new Problem('unreachable', `This browser does not let the page reach ${origin}. Allow it in the settings of this site, next to the address of the page.`);
  return new Problem('unreachable', [
    `Nothing came back from ${origin}. Check that ${setup.provider === 'other' ? 'the server' : who} runs there and lets this page in: ${own.letIn(location.origin)}.`,
    state === 'prompt' ? 'If the browser asks whether this page may reach other apps, allow it.' : '',
    // its answer to a wrong key looks like no answer.
    setup.provider === 'vllm' ? 'A wrong key looks the same here.' : '',
  ].filter(Boolean).join(' '));
}
