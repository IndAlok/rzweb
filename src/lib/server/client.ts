// from online.json. unset without an online server.
export const onlineServer = () => import.meta.env.VITE_ONLINE_SERVER_URL?.replace(/\/+$/, '') || undefined;

export class ServerError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
  }
}

const patience = 30_000;

interface Question extends RequestInit {
  key?: string;
  signal?: AbortSignal;
}

const unanswered = () => new ServerError('The online server does not answer. Everything else works without it.', 'unavailable');

// only uploads may be slow to respond.
export async function ask(path: string, { key, signal, ...init }: Question = {}): Promise<Response> {
  const server = onlineServer();
  if (!server) throw new ServerError('This copy of RzWeb has no online server.', 'unavailable');
  signal?.throwIfAborted();
  const stop = new AbortController();
  signal?.addEventListener('abort', () => stop.abort(signal.reason), { once: true });
  const timer = init.body ? undefined : setTimeout(() => stop.abort(), patience);
  let response: Response;
  try {
    response = await fetch(server + path, {
      cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', ...init,
      headers: { accept: 'application/json', ...key && { authorization: 'Bearer ' + key }, ...init.headers },
      signal: stop.signal,
    });
  } catch {
    signal?.throwIfAborted();
    throw unanswered();
  } finally {
    clearTimeout(timer);
  }
  if (response.ok) return response;
  const { code, message } = await response.json().catch(() => ({})) as { code?: string; message?: string };
  throw new ServerError(message ?? `The online server answered with an error (HTTP ${response.status}).`, code ?? 'unavailable');
}

// connections can break mid response.
const whole = <T>(body: Promise<T>, signal?: AbortSignal) => body.catch(() => {
  signal?.throwIfAborted();
  throw unanswered();
});

export const askJson = async <T>(path: string, question?: Question) => whole((await ask(path, question)).json() as Promise<T>, question?.signal);

export async function askBytes(path: string, question?: Question) {
  const response = await ask(path, question);
  return { headers: response.headers, data: new Uint8Array(await whole(response.arrayBuffer(), question?.signal)) };
}

export interface ServerState {
  version?: string;
  // engine id, named as the page does.
  runtime?: string;
  sessions: number;
  session_limit: number;
  waiting: number;
  jobs_waiting: number;
  disk_full?: boolean;
  file_limit_mb: number;
  link_limit_mb: number;
}

export const serverState = (signal?: AbortSignal) => askJson<ServerState>('/health', { signal });

export function checkSize(size: number, limit: number, what: string) {
  const inMiB = (bytes: number) => (Math.ceil(bytes / 2 ** 20 * 10) / 10).toLocaleString('en-US') + ' MiB';
  if (size > limit * 2 ** 20) throw new ServerError(`${what} has ${inMiB(size)}. The online server takes up to ${limit} MiB.`, 'too-large');
}
