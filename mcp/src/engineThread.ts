// the engine blocks its thread while a command runs. the server therefore works in a worker, and this side
// keeps reading requests, so that cancelling one ends its command.
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import type { Transport, TransportSendOptions } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage, RequestId } from '@modelcontextprotocol/sdk/types.js';
import { WasmEngine } from './engine.js';
import { diskFiles } from './fileScope.js';
import { createRzwebMcpServer, type Rights, type ServerOptions } from './server.js';
import { DiskContextStore, type StoreLimits } from './store.js';

export interface ThreadOptions {
  rights: Rights;
  files?: string[];
  limits: StoreLimits;
  symbols?: ServerOptions['symbols'];
}

// what runs in the thread at the moment. stop makes the engine give up at the next place where it asks.
export interface RunningCall {
  stop(): void;
}

// a cancelled request leaves its number in one of these slots.
const slots = 1024;
type ToWorker = { message: JSONRPCMessage; number: number };
type FromWorker = { message: JSONRPCMessage; options?: TransportSendOptions } | { running: number };

const isRequest = (message: JSONRPCMessage) => 'method' in message && 'id' in message;
const isAnswer = (message: JSONRPCMessage) => !('method' in message) && 'id' in message;

// the project of a call to one tool.
function projectOf(message: JSONRPCMessage, tool: string) {
  if (!('method' in message) || message.method !== 'tools/call') return undefined;
  const { name, arguments: input } = message.params as { name?: string; arguments?: { context_id?: string } };
  return name === tool ? input?.context_id : undefined;
}

export async function serveInThread(
  transport: Transport, data: object, script = new URL(import.meta.url), watch?: (call: RunningCall | undefined) => void,
) {
  const stops = new Int32Array(new SharedArrayBuffer(4 * slots));
  const worker = new Worker(script, { workerData: { ...data, stops } });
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
      watch?.(number ? { stop: () => stop(number) } : undefined);
    } else {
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

  constructor(private readonly deliver: (message: JSONRPCMessage, receive: () => void) => void) {}

  async start() {
    parentPort!.on('message', ({ message, number }: ToWorker) => {
      if (isRequest(message)) this.numbers.set((message as { id: RequestId }).id, number);
      this.deliver(message, () => this.onmessage?.(message));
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

// the side of the thread. deliver can surround the work on a message.
export async function answerInThread(
  options: Omit<ServerOptions, 'stop'>, deliver: (message: JSONRPCMessage, receive: () => void) => void = (_, receive) => receive(),
) {
  const { stops } = workerData as { stops: Int32Array };
  const port = new PortTransport(deliver);
  const tell = (running: number) => parentPort!.postMessage({ running } satisfies FromWorker);
  let running = 0;
  await options.store.init();
  const server = createRzwebMcpServer({
    ...options,
    stop: {
      begin(request) {
        running = port.numbers.get(request) ?? 0;
        tell(running);
      },
      requested: () => running > 0 && Atomics.load(stops, running % slots) === running,
      end() {
        running = 0;
        tell(running);
      },
    },
  });
  await server.connect(port);
  tell(0);
}

if (!isMainThread && workerData?.options) {
  const { rights, files, limits, symbols } = (workerData as { options: ThreadOptions }).options;
  await answerInThread({ store: new DiskContextStore(undefined, limits), engine: new WasmEngine(), rights, files: diskFiles(files), symbols });
}
