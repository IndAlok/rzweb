// the engine blocks its thread while a command runs. the server therefore works in a worker, and this side
// keeps reading requests, so that cancelling one ends its command. it loads nothing of the server, which the worker loads itself.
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

// what runs in the thread at the moment. stop makes the engine give up at the next place where it asks.
export interface RunningCall {
  id: RequestId | undefined;
  stop(): void;
  // false when its client gave it up.
  wanted(): boolean;
}

// a cancelled request leaves its number in one of these slots.
export const slots = 1024;
export type ToWorker = { message: JSONRPCMessage; number: number };
export type FromWorker = { message: JSONRPCMessage; options?: TransportSendOptions } | { running: number };

export const isRequest = (message: JSONRPCMessage) => 'method' in message && 'id' in message;
export const isAnswer = (message: JSONRPCMessage) => !('method' in message) && 'id' in message;

// the project of a call to one tool.
function projectOf(message: JSONRPCMessage, tool: string) {
  if (!('method' in message) || message.method !== 'tools/call') return undefined;
  const { name, arguments: input } = (message.params ?? {}) as { name?: string; arguments?: { context_id?: string } | null };
  return name === tool ? input?.context_id : undefined;
}

export async function serveInThread(
  given: Transport | Promise<Transport>, data: object, script = new URL('./engineServer.js', import.meta.url), watch?: (call: RunningCall | undefined) => void,
) {
  const stops = new Int32Array(new SharedArrayBuffer(4 * slots));
  const worker = new Worker(script, { workerData: { ...data, stops } });
  const ready = new Promise<void>((resolve, reject) => {
    worker.once('message', () => resolve());
    worker.once('error', reject);
  });
  // the worker starts while the transport is loaded.
  const [transport] = await Promise.all([given, ready]);
  const open = new Map<RequestId, { number: number; analysis?: string }>();
  let last = 0;
  let running = 0;
  // the process ends with its input as soon as nothing is left to answer.
  const hold = () => { if (open.size || running) worker.ref(); else worker.unref(); };
  const stop = (number: number) => Atomics.store(stops, number % slots, number);

  transport.onmessage = message => {
    let number = 0;
    if (isRequest(message)) {
      number = ++last;
      open.set((message as { id: RequestId }).id, { number, analysis: projectOf(message, 'analysis_start') });
    }
    const analysis = projectOf(message, 'analysis_cancel');
    if (analysis) for (const row of open.values()) if (row.analysis === analysis) stop(row.number);
    if ('method' in message && message.method === 'notifications/cancelled') {
      const id = (message.params as { requestId?: RequestId } | undefined)?.requestId;
      const request = id === undefined ? undefined : open.get(id);
      if (request) stop(request.number);
      // nobody gets an answer to it.
      open.delete(id!);
    }
    worker.postMessage({ message, number } satisfies ToWorker);
    hold();
  };
  worker.on('message', (reply: FromWorker) => {
    if ('running' in reply) {
      const { running: number } = reply;
      running = number;
      const [id] = [...open].find(([, row]) => row.number === number) ?? [];
      watch?.(number ? { id, stop: () => stop(number), wanted: () => id !== undefined && open.has(id) } : undefined);
    } else {
      if (isAnswer(reply.message)) open.delete((reply.message as { id: RequestId }).id);
      transport.send(reply.message, reply.options).catch(error => console.error(String(error)));
    }
    hold();
  });
  worker.on('error', error => { throw error; });
  await transport.start();
}
