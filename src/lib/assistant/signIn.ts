import { cannotAsk, Problem } from './problems';

// openrouter gives a visitor a key without pasting one (pkce). it is never kept on the device.
const SITE = 'https://openrouter.ai';

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export interface SignIn { url: string; verifier: string; state: string }

// public/signed-in.js sends what came back over this channel until a tab has taken it.
export const signInChannel = 'rzweb-sign-in';
export interface CameBack { code: string | null; state: string | null }
// safari before 15.4 has no channels.
export const canSignIn = () => 'BroadcastChannel' in globalThis;

// limit is the most this key can spend, in us dollars.
export async function beginSignIn(back: string, limit?: number): Promise<SignIn> {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const state = crypto.randomUUID();
  const query = new URLSearchParams({ callback_url: back, code_challenge: challenge, code_challenge_method: 'S256', state, ...limit ? { limit: String(limit) } : {} });
  return { url: `${SITE}/auth?${query}`, verifier, state };
}

export async function finishSignIn({ verifier }: SignIn, code: string | null, signal: AbortSignal): Promise<string> {
  if (!code) throw new Problem('key', 'OpenRouter did not finish the sign-in. Try it again.');
  let response: Response;
  try {
    response = await fetch(SITE + '/api/v1/auth/keys', {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal, redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' }),
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Problem('unreachable', 'OpenRouter could not be reached to finish the sign-in. Check the connection and try it again.');
  }
  const { key } = response.ok ? await response.json() : { key: null };
  if (typeof key !== 'string' || !key || cannotAsk({ address: SITE, key })) throw new Problem('key', 'OpenRouter gave no key for this sign-in. A sign-in works once and for ten minutes, try it again.');
  return key;
}
