import { expect, it } from 'vitest';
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

it('gives other work a turn and ends with the same result', async () => {
  expect(runNow(count(5))).toBe(5);
  const longest = { ms: 0 };
  let before = performance.now();
  const watch = setInterval(() => {
    longest.ms = Math.max(longest.ms, performance.now() - before);
    before = performance.now();
  }, 1);
  expect(await new Promise(done => runInTurns(count(60, () => spin(2)), done))).toBe(60);
  clearInterval(watch);
  expect(longest.ms).toBeGreaterThan(0);
  expect(longest.ms).toBeLessThan(100);
});

it('can be called off', async () => {
  let steps = 0;
  const stop = runInTurns(count(1000, () => { steps++; spin(1); }), () => { throw Error('it went on'); });
  stop();
  const before = steps;
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(steps).toBe(before);
});
