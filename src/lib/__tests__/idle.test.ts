import { afterEach, expect, it, vi } from 'vitest';
import { runInTurns, runNow, type Work } from '../idle';

function* count(steps: number, step = () => {}): Work<number> {
  for (let i = 0; i < steps; i++) {
    step();
    yield;
  }
  return steps;
}
const spin = (ms: number) => {
  const end = performance.now() + ms;
  while (performance.now() < end);
};

// each message is a task of its own, as in a browser. node hands out up to a thousand in one go, and no timer runs in between.
class Channel {
  port1 = { onmessage: null as (() => void) | null, close() { this.onmessage = null; } };
  port2 = { postMessage: () => void setImmediate(() => this.port1.onmessage?.()) };
}
afterEach(() => vi.unstubAllGlobals());

it('gives other work a turn and ends with the same result', async () => {
  expect(runNow(count(5))).toBe(5);
  vi.stubGlobal('MessageChannel', Channel);
  let [turns, longest, before] = [0, 0, performance.now()];
  const watch = setInterval(() => {
    turns++;
    longest = Math.max(longest, performance.now() - before);
    before = performance.now();
  }, 1);
  expect(await new Promise(done => runInTurns(count(60, () => spin(2)), done))).toBe(60);
  clearInterval(watch);
  // 120 ms of work in pieces of six.
  expect(turns).toBeGreaterThan(5);
  expect(longest).toBeLessThan(100);
});

it('can be called off', async () => {
  let steps = 0;
  const stop = runInTurns(count(1000, () => { steps++; spin(1); }), () => { throw Error('it went on'); });
  stop();
  const before = steps;
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(steps).toBe(before);
});
