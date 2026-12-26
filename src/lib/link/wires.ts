import { readerOf } from '../../../mcp/src/answerReader';
import { sealedWire } from '../../../mcp/src/sealedWire';
import { messageLimit, proofOf, type Invite, type Wire } from '../../../mcp/src/tabLink';

// the message is for the person.
export class LinkError extends Error {}

const wait = 1000;
const WEBKIT = /AppleWebKit(?!.*Chrom(e|ium)\/)/;

async function permission(): Promise<PermissionState | null> {
  try { return (await navigator.permissions.query({ name: 'loopback-network' as PermissionName })).state; } catch { return null; }
}

// a browser does not tell the page why nothing came back.
async function unreachable() {
  if (location.protocol === 'https:' && WEBKIT.test(navigator.userAgent))
    return 'Safari does not let a page reach a program on this computer. Open RzWeb and the link in Chrome, Edge or Firefox.';
  const state = await permission();
  if (state === 'denied') return 'This browser does not let the page reach a program on this computer. Allow it in the settings of this site, next to the address of the page, and try again.';
  return ['The AI client does not answer. Check that it runs on this computer and that the link is its newest one.',
    state === 'prompt' ? 'If the browser asks whether this page may reach other apps on this device, allow it.' : ''].filter(Boolean).join(' ');
}

const refusals: Record<number, string> = {
  403: 'This link has ended, or it belongs to another page. Get a new one from the AI client.',
  409: 'Another tab uses this link already. End it there, or get a new link from another client.',
  413: 'This answer is too large to send.',
};

// another program can say anything here.
function greeting(line: string): { tab?: string; proof?: string } {
  try { return JSON.parse(line) ?? {}; } catch { return {}; }
}

async function openNear({ port, secret }: Extract<Invite, { way: 'near' }>, hello: string, signal: AbortSignal): Promise<Wire> {
  const stop = new AbortController();
  signal.addEventListener('abort', () => stop.abort(), { once: true });
  const nonce = crypto.randomUUID();
  const [proof, expected] = await Promise.all([proofOf('tab', port, secret, nonce), proofOf('client', port, secret, nonce)]);
  const post = async (path: string, body: string, tab?: string): Promise<Response> => {
    const init: RequestInit = {
      method: 'POST', body, signal: stop.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { Authorization: `Proof ${nonce}.${proof}`, 'Content-Type': 'application/json', ...tab ? { 'Rzweb-Tab': tab } : {} },
    };
    const response = await fetch(`http://127.0.0.1:${port}${path}`, init).catch(async (error: unknown) => {
      throw stop.signal.aborted ? error : new LinkError(await unreachable());
    });
    // somebody has tried a wrong secret a moment ago.
    if (response.status === 429) {
      await new Promise(done => setTimeout(done, wait));
      stop.signal.throwIfAborted();
      return post(path, body, tab);
    }
    if (!response.ok) throw new LinkError(refusals[response.status] ?? `The AI client refused the link (error ${response.status}).`);
    return response;
  };

  const reader = readerOf(await post('/tab', hello))!;
  const decoder = new TextDecoder();
  let text = '', over = false, sending = Promise.resolve();
  // a message can come in many pieces, so only the new part is searched.
  const lines = async function* () {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      const parts = decoder.decode(value, { stream: true }).split('\n');
      parts[0] = text + parts[0];
      text = parts.pop()!;
      if (text.length > messageLimit) throw new LinkError('The AI client sent a message that is too large.');
      yield* parts;
    }
  }();
  const first = await lines.next();
  if (first.done) throw new LinkError('The AI client has ended the link.');
  const { tab, proof: shown } = greeting(first.value);
  if (!tab || shown !== expected) {
    stop.abort();
    throw new LinkError('Another program answered in place of the AI client, so the link was not opened. Get a new link from the AI client.');
  }
  const finish = (reason: string) => {
    if (over) return;
    over = true;
    stop.abort();
    wire.onclose(reason);
  };
  const wire: Wire = {
    send(message) {
      if (over) return;
      sending = sending.then(async () => { if (!stop.signal.aborted) await post('/tab/message', message, tab); })
        .catch(error => finish(error instanceof Error ? error.message : String(error)));
    },
    close() {
      if (over) return;
      over = true;
      void sending.then(() => stop.abort());
    },
    onmessage: () => {}, onclose: () => {},
  };
  // the caller sets its handlers first.
  setTimeout(async () => {
    try {
      for await (const line of lines) if (line && !over) wire.onmessage(line);
    } catch (error) {
      // anything else is an ended connection, told below.
      if (error instanceof LinkError) finish(error.message);
    }
    finish('The AI client was closed.');
  });
  return wire;
}

async function openFar({ pair, secret }: Extract<Invite, { way: 'far' }>, hello: string, relay: string, signal: AbortSignal): Promise<Wire> {
  const socket = new WebSocket(`${relay}/${pair}/tab`);
  const stop = () => socket.close();
  signal.addEventListener('abort', stop, { once: true });
  try {
    const wire = await sealedWire(socket, secret, 'tab').catch(error => { throw new LinkError((error as Error).message); });
    wire.send(hello);
    return wire;
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

// the address stands in online.json. a build without one links only to clients on the same computer.
export const relayAddress = () => import.meta.env.VITE_RELAY_URL?.replace(/\/+$/, '') || undefined;

export function openWire(invite: Invite, hello: string, signal: AbortSignal): Promise<Wire> {
  if (invite.way === 'near') return openNear(invite, hello, signal);
  const relay = relayAddress();
  if (!relay) return Promise.reject(new LinkError('This copy of RzWeb links only to AI clients on the same computer. Start the client without --relay.'));
  return openFar(invite, hello, relay, signal);
}
