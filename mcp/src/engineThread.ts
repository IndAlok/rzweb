// the engine blocks its thread during a command, so it runs in a worker while this side reads requests
// and can cancel. it loads nothing of the server.
import { Worker } from 'node:worker_threads';
import type { Transport, TransportSendOptions } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage, RequestId } from '@modelcontextprotocol/sdk/types.js';
import type { Rights, ServerOptions } from './server.js';
import type { StoreLimits } from './store.js';

export interface ThreadOptions {
  rights: Rights;
  files?: string[];
  limits: StoreLimits;
  symbols?: ServerOptions['symbols'];
  // files that the engine loads with each session.
  plugins?: string[];
}

export interface RunningCall {
  id: RequestId | undefined;
  stop(): void;
  wanted(): boolean;
}

// a cancelled request leaves its number in one of these slots.
export const slots = 1024;
export type ToWorker = { message: JSONRPCMessage; number: number };
export type FromWorker = { message: JSONRPCMessage; options?: TransportSendOptions } | { running: number } | { loading: string | undefined };

export const isRequest = (message: JSONRPCMessage) => 'method' in message && 'id' in message;
export const isAnswer = (message: JSONRPCMessage) => !('method' in message) && 'id' in message;

function projectOf(message: JSONRPCMessage, tool: string) {
  if (!('method' in message) || message.method !== 'tools/call') return undefined;
  const { name, arguments: input } = (message.params ?? {}) as { name?: string; arguments?: { context_id?: string } | null };
  return name === tool ? input?.context_id : undefined;
}

// how long a stopped call may take to answer. host/worker.ts waits half as long.
const patience = 10_000;
// as long as the page gives a plugin to start.
const pluginPatience = 20_000;
const again = 'rzweb-again';

export interface EngineThread {
  busy(): boolean;
  end(): void;
}

export async function serveInThread(
  given: Transport | Promise<Transport>, data: object, script = new URL('./engineServer.js', import.meta.url), watch?: (call: RunningCall | undefined) => void,
): Promise<EngineThread> {
  const stops = new Int32Array(new SharedArrayBuffer(4 * slots));
  let endless: string | undefined;
  const begin = () => new Worker(script, { workerData: { ...data, stops, endless } });
  let worker = begin();
  const ready = new Promise<void>((resolve, reject) => {
    worker.once('message', () => resolve());
    worker.once('error', reject);
  });
  const [transport] = await Promise.all([given, ready]);
  const open = new Map<RequestId, { message: JSONRPCMessage; number: number; analysis?: string }>();
  const greeting: JSONRPCMessage[] = [];
  let last = 0;
  let running: { number: number; id?: RequestId } | undefined;
  let ending = false;
  let late: NodeJS.Timeout | undefined;
  let starting: NodeJS.Timeout | undefined;
  const hold = () => { if (open.size || running) worker.ref(); else worker.unref(); };
  const post = (message: JSONRPCMessage, number: number) => worker.postMessage({ message, number } satisfies ToWorker);
  const send = (message: JSONRPCMessage, options?: TransportSendOptions) => {
    if (isAnswer(message)) open.delete((message as { id: RequestId }).id);
    transport.send(message, options).catch(error => console.error(String(error)));
  };
  const checkStop = () => {
    if (running && Atomics.load(stops, running.number % slots) === running.number) late ??= setTimeout(() => renew(), patience);
  };
  const stop = (number: number) => {
    Atomics.store(stops, number % slots, number);
    checkStop();
  };

  // a command that ignores the stop dies with its thread. queued calls move to a new one.
  async function renew(plugin?: string) {
    const stuck = running;
    clearTimeout(starting);
    endless ??= plugin;
    const [{ errorResult, jsonResult }, { endlessPlugin }] = await Promise.all([import('./reply.js'), import('./ownPlugins.js')]);
    await worker.terminate();
    const answer = (id: RequestId, result: object) => send({ jsonrpc: '2.0', id, result } as JSONRPCMessage);
    const stopped = plugin ? errorResult('no-runtime', endlessPlugin(plugin)) : errorResult('cancelled', 'Stopped. The project is as it was last saved.');
    const analysis = [...open.values()].find(row => row.number === stuck?.number)?.analysis;
    if (stuck?.id !== undefined && (open.has(stuck.id) || running === stuck)) answer(stuck.id, stopped);
    for (const [id, { message }] of [...open]) {
      const cancels = projectOf(message, 'analysis_cancel');
      if (cancels && cancels === analysis) answer(id, jsonResult({ context_id: cancels, requested: true }));
      else if (ending) answer(id, stopped);
    }
    clearTimeout(late);
    late = running = undefined;
    watch?.(undefined);
    if (ending) return;
    worker = begin();
    listen();
    for (const message of greeting) post(isRequest(message) ? { ...message, id: again } as JSONRPCMessage : message, 0);
    for (const { message, number } of open.values()) post(message, number);
    hold();
  }

  transport.onmessage = message => {
    let number = 0;
    if (isRequest(message)) {
      number = ++last;
      open.set((message as { id: RequestId }).id, { message, number, analysis: projectOf(message, 'analysis_start') });
    }
    if ('method' in message && ['initialize', 'notifications/initialized'].includes(message.method)) greeting.push(message);
    const analysis = projectOf(message, 'analysis_cancel');
    if (analysis) for (const row of open.values()) if (row.analysis === analysis) stop(row.number);
    if ('method' in message && message.method === 'notifications/cancelled') {
      const id = (message.params as { requestId?: RequestId } | undefined)?.requestId;
      const request = id === undefined ? undefined : open.get(id);
      if (request) stop(request.number);
      open.delete(id!);
    }
    post(message, number);
    hold();
  };
  function listen() {
    worker.on('message', (reply: FromWorker) => {
      if ('loading' in reply) {
        const { loading } = reply;
        clearTimeout(starting);
        starting = loading ? setTimeout(() => renew(loading), pluginPatience) : undefined;
      } else if ('running' in reply) {
        const { running: number } = reply;
        const [id] = [...open].find(([, row]) => row.number === number) ?? [];
        clearTimeout(late);
        late = undefined;
        running = number ? { number, id } : undefined;
        watch?.(number ? { id, stop: () => stop(number), wanted: () => id !== undefined && open.has(id) } : undefined);
        checkStop();
      } else if (!isAnswer(reply.message) || (reply.message as { id: RequestId }).id !== again) send(reply.message, reply.options);
      hold();
    });
    worker.on('error', error => { throw error; });
  }
  listen();
  hold();
  await transport.start();
  return {
    busy: () => open.size > 0 || running !== undefined,
    end() {
      ending = true;
      for (const { number } of open.values()) stop(number);
      setTimeout(() => renew(), patience).unref();
    },
  };
}
