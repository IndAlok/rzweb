import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import type { Transport, TransportSendOptions } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage, RequestId } from '@modelcontextprotocol/sdk/types.js';
import { WasmEngine } from './engine.js';
import { isAnswer, isRequest, slots, type FromWorker, type ThreadOptions, type ToWorker } from './engineThread.js';
import { diskFiles } from './fileScope.js';
import { createRzwebMcpServer, type ServerOptions } from './server.js';
import { DiskContextStore } from './store.js';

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
  const { options, endless } = workerData as { options: ThreadOptions; endless?: string };
  const { rights, files, limits, symbols, plugins } = options;
  const engine = new WasmEngine(plugins, {
    refused: (name, reason) => console.error(`rzweb-mcp did not load the plugin ${name}. ${reason}`),
    loading: name => parentPort!.postMessage({ loading: name } satisfies FromWorker),
    endless,
  });
  await answerInThread({ store: new DiskContextStore(undefined, limits), engine, rights, files: diskFiles(files), symbols });
}
