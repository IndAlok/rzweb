// a client ends the server by closing its input. somebody may still read the answers then: a pipe does, a client that is gone does not.
import { fstatSync, writeSync } from 'node:fs';
import type { EngineThread } from './engineThread.js';

// a program between the client and the server, such as npx, can hide that the client is gone.
const longest = 10 * 60_000;
// windows keeps the number of a parent that is gone.
const parent = process.ppid;

const codeOf = (task: () => unknown) => {
  try {
    task();
    return undefined;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code;
  }
};

function isGone() {
  if (process.platform !== 'win32') {
    // node connects its children through sockets, and those tell with an empty write. a pipe tells only with a real one.
    return process.ppid !== parent || codeOf(() => fstatSync(1).isSocket() && writeSync(1, '')) === 'EPIPE';
  }
  return codeOf(() => process.kill(parent, 0)) === 'ESRCH';
}

export function endWithClient(thread: EngineThread) {
  let timers: NodeJS.Timeout[] = [];
  const end = () => {
    timers.forEach(clearInterval);
    thread.end();
  };
  // no answer arrives any more, whatever still comes in.
  process.stdout.on('error', () => {
    process.stdin.destroy();
    end();
  });
  process.stdin.once('end', () => {
    if (!thread.busy()) return;
    if (isGone()) return end();
    timers = [setInterval(() => { if (isGone()) end(); }, 1000), setTimeout(end, longest)];
    // the calls hold the process, not these.
    for (const timer of timers) timer.unref();
  });
}
