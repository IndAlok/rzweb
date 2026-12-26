// the process of one account that is at work. its folder and its key come over the channel, never on the command line.
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { serveInThread, type RunningCall } from '../engineThread.js';
import type { WorkerNote, WorkerStart } from './messages.js';

// how long a stopped call may take to answer.
const grace = 5000;

const note = (message: WorkerNote) => new Promise<void>(resolve => process.send!(message, () => resolve()));
const leave = (over: 'time' | 'memory') => note({ over }).then(() => process.exit(1));

function watcher({ seconds, memory }: WorkerStart) {
  let timer: NodeJS.Timeout | undefined;
  return (call: RunningCall | undefined) => {
    clearInterval(timer);
    if (!call) return;
    const begun = process.cpuUsage();
    let stopped = 0;
    timer = setInterval(() => {
      if (process.memoryUsage.rss() > memory) return void leave('memory');
      if (stopped) {
        if (Date.now() - stopped > grace) void leave('time');
        return;
      }
      const { user, system } = process.cpuUsage(begun);
      if (user + system < seconds * 1e6) return;
      stopped = Date.now();
      void note({ over: 'time' });
      call.stop();
    }, 250);
  };
}

process.on('disconnect', () => process.exit(0));
process.once('message', async (start: WorkerStart) => {
  const transport: Transport = {
    async start() {
      process.on('message', message => transport.onmessage?.(message as JSONRPCMessage));
    },
    async send(message) {
      process.send!(message);
    },
    async close() {},
  };
  await serveInThread(transport, { start }, new URL('./thread.js', import.meta.url), watcher(start));
  await note({ ready: true });
});
