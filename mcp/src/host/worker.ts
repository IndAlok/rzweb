// the folder and key come over the channel, never on the command line.
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { isAnswer, serveInThread, type RunningCall } from '../engineThread.js';
import type { TimeIsUp, WorkerNote, WorkerStart } from './messages.js';

const grace = 5000;

const note = (message: WorkerNote) => new Promise<void>(resolve => process.send!(message, () => resolve()));
const leave = (over: 'time' | 'memory') => note({ over }).then(() => process.exit(1));

function watcher({ seconds, memory }: WorkerStart) {
  let timer: NodeJS.Timeout | undefined;
  let running: RunningCall | undefined;
  let stopped = 0;
  const end = () => {
    if (stopped) return;
    stopped = Date.now();
    void note({ over: 'time' });
    running!.stop();
  };
  const watch = (call: RunningCall | undefined) => {
    clearInterval(timer);
    void note({ running: call && Number(call.id) });
    running = call;
    stopped = 0;
    if (!call) return;
    const begun = process.cpuUsage();
    timer = setInterval(() => {
      if (process.memoryUsage.rss() > memory) return void leave('memory');
      // the engine was already told. queued calls do not wait for one that ignores it.
      if (!call.wanted()) stopped ||= Date.now();
      if (stopped) {
        if (Date.now() - stopped > grace) void leave('time');
        return;
      }
      const { user, system } = process.cpuUsage(begun);
      if (user + system >= seconds * 1e6) end();
    }, 250);
  };
  return { watch, late: (id: number) => { if (running?.id === id) end(); } };
}

process.on('disconnect', () => process.exit(0));
process.once('message', async (start: WorkerStart) => {
  // set when the engine was refused memory, so the failure can name the limit.
  const refused = new Int32Array(new SharedArrayBuffer(4));
  const { watch, late } = watcher(start);
  const transport: Transport = {
    async start() {
      process.on('message', (message: JSONRPCMessage | TimeIsUp) => 'late' in message ? late(message.late) : transport.onmessage?.(message));
    },
    async send(message) {
      if (isAnswer(message) && Atomics.exchange(refused, 0, 0)) void note({ over: 'memory' });
      process.send!(message);
    },
    async close() {},
  };
  await serveInThread(transport, { start, refused }, new URL('./thread.js', import.meta.url), watch);
  await note({ ready: true });
});
