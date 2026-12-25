import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ByteBlocks, type FilePiece } from '../blocks';

const BLOCK = 16384;
const size = 100 * BLOCK + 100;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

// a file whose bytes say where they are, and questions that are answered by hand.
function file(byteOf = (at: number) => (at / BLOCK) & 255) {
  const asked: { at: number; length: number; answer: (piece?: Partial<FilePiece>) => Promise<void>; fail: (error: Error) => Promise<void> }[] = [];
  let told = 0;
  const blocks = new ByteBlocks((at, length) => new Promise((resolve, reject) => {
    asked.push({
      at, length,
      answer: async piece => { resolve({ bytes: Uint8Array.from({ length }, (_, i) => byteOf(at + i)), ...piece }); await vi.advanceTimersByTimeAsync(0); },
      fail: async error => { reject(error); await vi.advanceTimersByTimeAsync(0); },
    });
  }), size, () => { told++; });
  return { blocks, asked, told: () => told, places: () => asked.map(({ at, length }) => [at / BLOCK, length / BLOCK]) };
}

test('reads what is shown, then its neighbours, and nothing twice', async () => {
  const { blocks, asked, places, told } = file();
  blocks.show(5 * BLOCK + 10, 5 * BLOCK + 700);
  expect(blocks.piece(5 * BLOCK + 10, 5 * BLOCK + 20)).toBeNull();
  expect(places()).toEqual([[5, 1]]);
  await asked[0].answer();
  expect([...blocks.piece(5 * BLOCK + 10, 5 * BLOCK + 12)!.bytes]).toEqual([5, 5]);
  await asked[1].answer();
  await asked[2].answer();
  expect(places()).toEqual([[5, 1], [6, 1], [4, 1]]);
  expect(told()).toBe(3);
  // across two blocks that are here.
  blocks.show(6 * BLOCK - 2, 6 * BLOCK + 2);
  expect([...blocks.piece(6 * BLOCK - 2, 6 * BLOCK + 2)!.bytes]).toEqual([5, 5, 6, 6]);
  expect(places().slice(3)).toEqual([[7, 1]]);
});

test('the end of the file is a short block', async () => {
  const { blocks, asked, places } = file();
  blocks.show(size - 50, size + 500);
  expect(places()).toEqual([[100, 100 / BLOCK]]);
  await asked[0].answer();
  expect(blocks.piece(size - 1, size)!.bytes).toHaveLength(1);
  expect(blocks.piece(size - 1, size + 1)).toBeNull();
  expect(blocks.failure).toBeNull();
});

test('while a question is open, only the last place is remembered', async () => {
  const { blocks, asked, places } = file();
  blocks.show(0, 700);
  for (const place of [10, 20, 30, 40]) blocks.show(place * BLOCK, place * BLOCK + 700);
  expect(places()).toEqual([[0, 1]]);
  await asked[0].answer();
  expect(places()).toEqual([[0, 1], [40, 1]]);
});

test('a drag reads where it rests, and shows something now and then when it takes long', async () => {
  const { blocks, asked, places } = file();
  blocks.show(0, 700);
  await asked[0].answer();
  await asked[1].answer();
  // 30 steps within 300 ms.
  for (let place = 3; place < 33; place++) {
    blocks.show(place * 3 * BLOCK, place * 3 * BLOCK + 700, true);
    await vi.advanceTimersByTimeAsync(5);
  }
  expect(places()).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(60);
  expect(places()[2]).toEqual([96, 1]);
  await asked[2].answer();
  await asked[3].answer();
  await asked[4].answer();
  for (let step = 0; step < 100; step++) {
    const place = 90 - (step % 80);
    blocks.show(place * BLOCK, place * BLOCK + 700, true);
    blocks.show((place - 5) * BLOCK, (place - 5) * BLOCK + 700, true);
    await vi.advanceTimersByTimeAsync(10);
    await asked[asked.length - 1].answer();
  }
  expect(places().length).toBeGreaterThan(6);
  expect(places().length).toBeLessThan(20);
});

test('other bytes replace the shown ones only when they are here', async () => {
  let value = 1;
  const { blocks, asked, places } = file(() => value);
  blocks.show(3 * BLOCK, 3 * BLOCK + 700);
  for (const index of [0, 1, 2]) await asked[index].answer();
  value = 2;
  blocks.renew(size);
  expect(blocks.piece(3 * BLOCK, 3 * BLOCK + 1)!.bytes[0]).toBe(1);
  expect(places()[3]).toEqual([3, 1]);
  await asked[3].answer();
  expect(blocks.piece(3 * BLOCK, 3 * BLOCK + 1)!.bytes[0]).toBe(2);
  // an answer from before a change is read again.
  value = 3;
  blocks.renew(size);
  const old = asked[asked.length - 1];
  await old.answer();
  await asked[asked.length - 1].answer();
  expect(blocks.piece(3 * BLOCK, 3 * BLOCK + 1)!.bytes[0]).toBe(3);
});

test('a failure stays until something else is asked for', async () => {
  const { blocks, asked, places, told } = file();
  blocks.show(0, 700);
  await asked[0].fail(new Error('The disk is gone.'));
  expect([blocks.failure, told(), places().length]).toEqual(['The disk is gone.', 1, 1]);
  blocks.retry();
  expect([blocks.failure, places().length]).toEqual([null, 2]);
  await asked[1].fail(new Error('Still gone.'));
  blocks.show(9 * BLOCK, 9 * BLOCK + 700);
  expect([blocks.failure, places().length]).toEqual([null, 3]);
});

test('knows what the file had before', async () => {
  const { blocks, asked } = file(() => 7);
  blocks.show(0, 700);
  const before = new Uint8Array(BLOCK).fill(7);
  before[3] = 9;
  await asked[0].answer({ before });
  await asked[1].answer();
  expect([...blocks.piece(2, 5)!.before!]).toEqual([7, 9, 7]);
  // a neighbour without changes has the same bytes.
  expect([...blocks.piece(BLOCK - 1, BLOCK + 1)!.before!]).toEqual([7, 7]);
  expect(blocks.piece(BLOCK, BLOCK + 1)!.before).toBeUndefined();
});

test('keeps a limited number of blocks and never drops a shown one', async () => {
  const { blocks, asked } = file();
  for (let place = 0; place < 90; place += 2) {
    blocks.show(place * BLOCK, (place + 2) * BLOCK);
    while (asked.length) await asked.shift()!.answer();
    expect(blocks.piece(place * BLOCK, (place + 2) * BLOCK)!.bytes).toHaveLength(2 * BLOCK);
  }
  expect(blocks.piece(0, 1)).toBeNull();
  expect(blocks.piece(80 * BLOCK, 80 * BLOCK + 1)).not.toBeNull();
});

test('says nothing after it was stopped', async () => {
  const { blocks, asked, told } = file();
  blocks.show(0, 700);
  blocks.stop();
  await asked[0].answer();
  expect([told(), asked.length]).toEqual([0, 1]);
});

test('typed bytes show at once, and what was read before them does not come back', async () => {
  const { blocks, asked, places, told } = file(() => 0);
  blocks.show(0, 700);
  await asked[0].answer();
  const before = told();
  blocks.put(2, Uint8Array.of(9, 8));
  expect(told()).toBe(before + 1);
  expect(blocks.piece(1, 5)).toEqual({ bytes: Uint8Array.of(0, 9, 8, 0), before: Uint8Array.of(0, 0, 0, 0) });
  // the first bytes that were typed keep what the file had.
  blocks.put(2, Uint8Array.of(7));
  expect(blocks.piece(2, 3)).toEqual({ bytes: Uint8Array.of(7), before: Uint8Array.of(0) });
  // nothing to show in a block that is not here, and nothing behind the end of one.
  blocks.put(size - 1, Uint8Array.of(1, 1));
  blocks.renew(size);
  await asked[1].answer();
  expect(blocks.piece(2, 3)!.bytes).toEqual(Uint8Array.of(7));
  expect(places()[2]).toEqual([0, 1]);
  // the same for one that is typed while they are on their way.
  blocks.put(2, Uint8Array.of(6));
  await asked[2].answer();
  expect(blocks.piece(2, 3)!.bytes).toEqual(Uint8Array.of(6));
  await asked[3].answer({ bytes: new Uint8Array(BLOCK).fill(5) });
  expect(blocks.piece(2, 3)).toEqual({ bytes: Uint8Array.of(5) });
});

test('what is held stays and is read again, wherever the view is', async () => {
  const { blocks, asked, places } = file();
  const answerAll = async () => { for (let i = 0; i < asked.length; i++) await asked[i].answer(); };
  blocks.show(0, 700);
  blocks.hold(8, 24);
  await answerAll();
  for (let place = 2; place < 90; place += 2) {
    blocks.show(place * BLOCK, place * BLOCK + 700);
    await answerAll();
  }
  expect(blocks.piece(8, 24)).not.toBeNull();
  expect(blocks.piece(4 * BLOCK, 4 * BLOCK + 1)).toBeNull();
  expect(places().filter(([place]) => !place)).toHaveLength(1);
  asked.length = 0;
  blocks.renew(size);
  await answerAll();
  expect(places()).toEqual([[88, 1], [89, 1], [87, 1], [0, 1]]);
});
