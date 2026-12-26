import { expect, it, vi } from 'vitest';
import { pageReader } from '../pageReader';

const rows = Array.from({ length: 95 }, (_, i) => i);
const page = (at: number) => rows.slice(at * 10, at * 10 + 10);

// a reader whose pages arrive when the test says so.
function setUp(ahead = false) {
  const asked: number[] = [];
  const signals: AbortSignal[] = [];
  const answers: { resolve: (rows: number[]) => void; reject: (error: Error) => void }[] = [];
  const reader = pageReader({
    total: 95, size: 10, first: page(0), ahead,
    read: (at, signal) => new Promise<number[]>((resolve, reject) => {
      asked.push(at);
      signals.push(signal);
      answers.push({ resolve, reject });
    }),
  });
  const told = vi.fn();
  reader.listen(told);
  // answers what is open, and what is asked for after that, as often as wanted.
  const answer = async (times = 1) => {
    for (let i = 0; i < times; i++) {
      answers[asked.length - 1].resolve(page(asked[asked.length - 1]));
      await new Promise(resolve => setTimeout(resolve));
    }
  };
  return { reader, asked, signals, answers, told, answer };
}

it('reads only the pages that someone looks at', async () => {
  const { reader, asked, told, answer } = setUp();
  reader.start();
  expect(asked).toEqual([]);
  reader.want([5, 6]);
  await answer(2);
  expect(asked).toEqual([5, 6]);
  expect([...reader.here().keys()]).toEqual([0, 5, 6]);
  expect(reader.here().get(6)).toEqual(page(6));
  expect(told).toHaveBeenCalledTimes(2);
});

it('drops a page that nobody waits for any more', async () => {
  const { reader, asked, signals, answer } = setUp();
  reader.want([2]);
  reader.want([7]);
  expect(signals[0].aborted).toBe(true);
  await answer();
  // the answer to the first question comes late and does not count.
  expect(asked).toEqual([2, 7]);
  await answer();
  expect([...reader.here().keys()]).toEqual([0, 7]);
});

it('gives all rows in their order, and reads no page twice', async () => {
  const { reader, asked, answer } = setUp();
  reader.want([4]);
  await answer();
  const all = reader.all();
  await answer(8);
  expect(await all).toEqual(rows);
  expect(asked).toEqual([4, 1, 2, 3, 5, 6, 7, 8, 9]);
  expect(await reader.all()).toEqual(rows);
  expect(asked).toHaveLength(9);
});

it('goes on by itself, but reads first what is looked at', async () => {
  const { reader, asked, told, answer } = setUp(true);
  reader.start();
  reader.want([8]);
  await answer(9);
  expect(asked).toEqual([1, 8, 2, 3, 4, 5, 6, 7, 9]);
  expect(reader.here().size).toBe(10);
  // once for the page that was looked at, once for all others.
  expect(told).toHaveBeenCalledTimes(2);
});

it('shows a page that was read ahead as soon as someone looks at it', async () => {
  const { reader, told, answer } = setUp(true);
  reader.start();
  await answer(3);
  expect(told).not.toHaveBeenCalled();
  reader.want([2]);
  expect(told).toHaveBeenCalledTimes(1);
  expect(reader.here().get(2)).toEqual(page(2));
});

it('stops when it is told to, and when a page cannot be read', async () => {
  const { reader, asked, answers, answer } = setUp();
  const first = reader.all();
  await answer(2);
  reader.stop();
  expect(await first).toBeNull();
  await answer();
  expect(asked).toEqual([1, 2, 3]);

  const second = reader.all();
  answers[asked.length - 1].reject(new Error('gone'));
  expect(await second).toBeNull();
  expect(asked).toEqual([1, 2, 3, 3]);
  // what was read before is still there, and the next question starts over.
  reader.want([3]);
  await answer();
  expect(reader.here().get(3)).toEqual(page(3));
});

it('reads several pages at once when all are needed, and one when somebody looks at it', async () => {
  const asked: [number, number][] = [];
  const reader = pageReader({
    total: 95, size: 10, first: page(0), together: 4,
    read: async (at, _, pages) => {
      asked.push([at, pages]);
      return rows.slice(at * 10, (at + pages) * 10);
    },
  });
  reader.want([6]);
  await new Promise(resolve => setTimeout(resolve));
  expect(asked).toEqual([[6, 1]]);
  expect(await reader.all()).toEqual(rows);
  expect(asked).toEqual([[6, 1], [1, 4], [5, 1], [7, 3]]);
  expect(reader.here().get(9)).toEqual(page(9));
});

it('goes on for the others when one gives up, and stops with the last', async () => {
  const { reader, asked, signals, answer } = setUp();
  const [filter, file] = [new AbortController(), new AbortController()];
  const [one, two] = [reader.all(filter.signal), reader.all(file.signal)];
  filter.abort();
  expect(await one).toBeNull();
  await answer(9);
  expect(await two).toEqual(rows);

  const other = setUp();
  const third = other.reader.all(file.signal);
  file.abort();
  expect(await third).toBeNull();
  expect([asked.length, signals[0].aborted, other.asked, other.signals[0].aborted]).toEqual([9, false, [1], true]);
});

it('has everything at once when there is one page', async () => {
  const read = vi.fn();
  const reader = pageReader({ total: 3, size: 10, first: [1, 2, 3], read, ahead: true });
  reader.start();
  expect(await reader.all()).toEqual([1, 2, 3]);
  expect(read).not.toHaveBeenCalled();
});
