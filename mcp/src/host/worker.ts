// the process of one account that is at work. its folder and its key come over the channel, never on the command line.
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { isAnswer, serveInThread, type RunningCall } from '../engineThread.js';
import type { WorkerNote, WorkerStart } from './messages.js';

// how long a stopped call may take to answer.
const grace = 5000;

const note = (message: WorkerNote) => new Promise<void>(resolve => process.send!(message, () => resolve()));
const leave = (over: 'time' | 'memory') => note({ over }).then(() => process.exit(1));

function watcher({ seconds, memory }: WorkerStart) {
  let timer: NodeJS.Timeout | undefined;
  return (call: RunningCall | undefined) => {
    clearInterval(timer);
    void note({ running: call && Number(call.id) });
    if (!call) return;
    const begun = process.cpuUsage();
    let stopped = 0;
    timer = setInterval(() => {
      if (process.memoryUsage.rss() > memory) return void leave('memory');
      // the engine was told already. the calls behind it do not wait for one that does not listen.
      if (!call.wanted()) stopped ||= Date.now();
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
  // set by the engine when it was refused more memory, so that a call that fails by it names the limit.
  const refused = new Int32Array(new SharedArrayBuffer(4));
  const transport: Transport = {
    async start() {
      process.on('message', message => transport.onmessage?.(message as JSONRPCMessage));
    },
    async send(message) {
      if (isAnswer(message) && Atomics.exchange(refused, 0, 0)) void note({ over: 'memory' });
      process.send!(message);
    },
    async close() {},
  };
  await serveInThread(transport, { start, refused }, new URL('./thread.js', import.meta.url), watcher(start));
  await note({ ready: true });
});
