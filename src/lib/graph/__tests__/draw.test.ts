import { beforeEach, expect, it, vi } from 'vitest';
import type { GraphShape } from '../layout';
import type { Drawing } from '../layout.worker';

const { workers, FakeWorker } = vi.hoisted(() => {
  const workers: InstanceType<typeof FakeWorker>[] = [];
  class FakeWorker {
    asked: unknown[] = [];
    ended = false;
    onmessage?: (event: { data: unknown }) => void;
    onerror?: (event: { preventDefault: () => void }) => void;
    constructor() { workers.push(this); }
    postMessage(shape: unknown) { this.asked.push(shape); }
    terminate() { this.ended = true; }
  }
  return { workers, FakeWorker };
});
vi.mock('../layout.worker?worker', () => ({ default: FakeWorker }));

let draw: typeof import('../draw');
beforeEach(async () => {
  workers.length = 0;
  vi.resetModules();
  draw = await import('../draw');
});

const shape = (blocks: number, more: Partial<GraphShape> = {}): GraphShape => ({ sizes: new Float64Array(blocks * 2).fill(20), edges: new Int32Array(0), entry: 0, ...more });
const places = (width: number) => ({ width }) as Drawing;
const never = () => { throw Error('called'); };

it('uses one worker for one graph after the other', () => {
  const laid = vi.fn();
  draw.prepareLayout();
  draw.startLayout(shape(1), laid, never);
  workers[0].onmessage!({ data: places(1) });
  draw.startLayout(shape(2), laid, never);
  workers[0].onmessage!({ data: places(2) });
  expect(laid.mock.calls).toEqual([[places(1)], [places(2)]]);
  expect([workers.length, workers[0].asked]).toEqual([1, [shape(1), shape(2)]]);
});

it('ends the work on a graph that nobody waits for', () => {
  const stop = draw.startLayout(shape(1), never, never);
  stop();
  expect(workers[0].ended).toBe(true);
  draw.startLayout(shape(2), never, never);
  expect([workers.length, workers[1].asked]).toEqual([2, [shape(2)]]);
});

it('says that a graph has no places', () => {
  const failed = vi.fn();
  const preventDefault = vi.fn();
  draw.startLayout(shape(1), never, failed);
  workers[0].onerror!({ preventDefault });
  expect([failed.mock.calls.length, preventDefault.mock.calls.length, workers[0].ended]).toEqual([1, 1, true]);
  expect(draw.drawingOf(shape(1))).toBeUndefined();
});

it('does not wait for a worker that failed before it had a graph', () => {
  const failed = vi.fn();
  draw.prepareLayout();
  workers[0].onerror?.({ preventDefault: () => undefined });
  draw.startLayout(shape(1), never, failed);
  expect([workers.length, workers[1]?.asked]).toEqual([2, [shape(1)]]);
  workers[1].onerror!({ preventDefault: () => undefined });
  expect(failed).toHaveBeenCalledTimes(1);
});

it('knows the places of the last graphs', () => {
  const give = (one: GraphShape, width: number) => {
    draw.startLayout(one, () => undefined, never);
    workers[0].onmessage!({ data: places(width) });
  };
  give(shape(3), 3);
  expect(draw.drawingOf(shape(3))).toEqual(places(3));
  for (const other of [shape(4), shape(3, { entry: 1 }), shape(3, { wide: 9 }), shape(3, { edges: [0, 1, 2] }), shape(3, { sizes: [20, 20, 20, 20, 20, 21] })])
    expect(draw.drawingOf(other)).toBeUndefined();
  for (let blocks = 4; blocks < 16; blocks++) give(shape(blocks), blocks);
  expect([draw.drawingOf(shape(3)), draw.drawingOf(shape(4))]).toEqual([undefined, places(4)]);
});
