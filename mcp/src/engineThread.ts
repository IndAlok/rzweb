// the engine blocks its thread while a command runs. the server therefore works in a worker, and this side
// keeps reading requests, so that cancelling one ends its command.
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import type { Transport, TransportSendOptions } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage, RequestId } from '@modelcontextprotocol/sdk/types.js';
import { WasmEngine } from './engine.js';
import { createRzwebMcpServer } from './server.js';
import { DiskContextStore, type StoreLimits } from './store.js';

export interface ThreadOptions {
  allowWrite: boolean;
  allowRaw: boolean;
  files?: string[];
  limits: StoreLimits;
}

// a cancelled request leaves its number in one of these slots.
const slots = 1024;
type ToWorker = { message: JSONRPCMessage; number: number };
type FromWorker = { message: JSONRPCMessage; options?: TransportSendOptions } | { busy: boolean };

const isRequest = (message: JSONRPCMessage) => 'method' in message && 'id' in message;
const isAnswer = (message: JSONRPCMessage) => !('method' in message) && 'id' in message;

// the project of a call to one tool.
function projectOf(message: JSONRPCMessage, tool: string) {
  if (!('method' in message) || message.method !== 'tools/call') return undefined;
  const { name, arguments: input } = message.params as { name?: string; arguments?: { context_id?: string } };
  return name === tool ? input?.context_id : undefined;
}

export async function serveInThread(transport: Transport, options: ThreadOptions) {
  const stops = new Int32Array(new SharedArrayBuffer(4 * slots));
  const worker = new Worker(new URL(import.meta.url), { workerData: { options, stops } });
  const open = new Map<RequestId, { number: number; analysis?: string }>();
  let last = 0;
  let busy = false;
  // the process ends with its input as soon as nothing is left to answer.
  const hold = () => { if (open.size || busy) worker.ref(); else worker.unref(); };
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
    if ('busy' in reply) busy = reply.busy;
    else {
      if (isAnswer(reply.message)) open.delete((reply.message as { id: RequestId }).id);
      transport.send(reply.message, reply.options).catch(error => console.error(String(error)));
    }
    hold();
  });
  await new Promise<void>((resolve, reject) => {
    worker.once('message', () => resolve());
    worker.once('error', reject);
  });
  worker.on('error', error => { throw error; });
  await transport.start();
}

class PortTransport implements Transport {
  onmessage?: Transport['onmessage'];
  onclose?: () => void;
  readonly numbers = new Map<RequestId, number>();

  async start() {
    parentPort!.on('message', ({ message, number }: ToWorker) => {
      if (isRequest(message)) this.numbers.set((message as { id: RequestId }).id, number);
      this.onmessage?.(message);
    });
  }
  async send(message: JSONRPCMessage, options?: TransportSendOptions) {
    if (isAnswer(message)) this.numbers.delete((message as { id: RequestId }).id);
    const { relatedRequestId } = options ?? {};
    parentPort!.postMessage({ message, options: { relatedRequestId } } satisfies FromWorker);
  }
  async close() {
    this.onclose?.();
  }
}

if (!isMainThread && parentPort && workerData?.stops) {
  const { options: { limits, ...access }, stops } = workerData as { options: ThreadOptions; stops: Int32Array };
  const port = new PortTransport();
  let running = 0;
  const store = new DiskContextStore(undefined, limits);
  await store.init();
  const server = createRzwebMcpServer({
    store, engine: new WasmEngine(), ...access,
    stop: {
      begin(request) {
        running = port.numbers.get(request) ?? 0;
        parentPort!.postMessage({ busy: true } satisfies FromWorker);
      },
      requested: () => running > 0 && Atomics.load(stops, running % slots) === running,
      end() {
        running = 0;
        parentPort!.postMessage({ busy: false } satisfies FromWorker);
      },
    },
  });
  await server.connect(port);
  parentPort.postMessage({ busy: false } satisfies FromWorker);
}
