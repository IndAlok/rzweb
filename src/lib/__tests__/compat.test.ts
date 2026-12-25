import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import { openDB } from 'idb';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const taken: [object, string][] = [
  [globalThis, 'structuredClone'], [Object, 'hasOwn'], [Crypto.prototype, 'randomUUID'], [Crypto.prototype, 'subtle'],
  [DataView.prototype, 'getBigUint64'], [DataView.prototype, 'getBigInt64'], [DataView.prototype, 'setBigUint64'],
  [AbortSignal.prototype, 'reason'], [AbortSignal.prototype, 'throwIfAborted'], [AbortController.prototype, 'abort'],
];
const natives = taken.map(([owner, name]) => Object.getOwnPropertyDescriptor(owner, name)!);
const numbers = new DataView(Uint8Array.of(0x80, 1, 2, 3, 4, 5, 6, 0xf7, 0x7f, 0xff).buffer);
const read = () => [true, false].flatMap(little => [0, 1, 2].flatMap(at => [numbers.getBigUint64(at, little), numbers.getBigInt64(at, little)]));
const write = () => [true, false].flatMap(little => [0n, 1n, -2n, 0x8001020304050607n, 1n << 64n].map(value => {
  const view = new DataView(new ArrayBuffer(10));
  view.setBigUint64(1, value, little);
  expect(() => view.setBigUint64(3, 1n, little)).toThrow(RangeError);
  return [...new Uint8Array(view.buffer)];
}));
const native = [read(), write()];

beforeAll(async () => {
  for (const [owner, name] of taken.slice(0, -1)) Reflect.deleteProperty(owner, name);
  // like a browser that knows no reason.
  const { value: abort } = natives.at(-1)!;
  AbortController.prototype.abort = function () { abort.call(this); };
  Reflect.deleteProperty(IDBCursor.prototype, 'request');
  vi.resetModules();
  await import('../compat');
});
afterAll(() => taken.forEach(([owner, name], index) => Object.defineProperty(owner, name, natives[index])));

it('reads and writes 64-bit numbers like the browser', () => {
  expect([read(), write()]).toEqual(native);
});

it('makes ids that a store takes', () => {
  const ids = Array.from({ length: 50 }, () => crypto.randomUUID());
  for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(new Set(ids).size).toBe(50);
});

it('hashes a file on a page without https', async () => {
  const data = Uint8Array.from({ length: 200 }, (_, i) => i);
  const part = data.subarray(7, 150);
  for (const input of [data, part, data.buffer, new Uint8Array()])
    expect(Buffer.from(await crypto.subtle.digest('SHA-256', input)).toString('hex')).toBe(createHash('sha256').update(new Uint8Array(input)).digest('hex'));
});

it('stops work with the reason that was given', () => {
  const controller = new AbortController();
  const { signal } = controller;
  expect(signal.reason).toBeUndefined();
  signal.throwIfAborted();
  const seen: unknown[] = [];
  signal.addEventListener('abort', () => seen.push(signal.reason));
  controller.abort('moved on');
  controller.abort('too late');
  expect(seen).toEqual(['moved on']);
  expect(signal.reason).toBe('moved on');
  expect(() => signal.throwIfAborted()).toThrow('moved on');
  const plain = new AbortController();
  plain.abort();
  expect(plain.signal.reason).toMatchObject({ name: 'AbortError' });
});

it('copies the plain data of a graph', () => {
  const layers = { name: 'a', rows: [['b'], []], at: { x: 1, y: null } };
  const copy = structuredClone(layers);
  expect(copy).toEqual(layers);
  expect(copy.rows[0]).not.toBe(layers.rows[0]);
  expect(copy.at).not.toBe(layers.at);
  const { hasOwn } = Object as any;
  expect([hasOwn(layers, 'rows'), hasOwn(layers, 'toString'), hasOwn(Object.create(null), 'a')]).toEqual([true, false, false]);
});

it('reads every row of a store and of an index with a cursor', async () => {
  const db = await openDB('rows', 1, {
    upgrade(created) { created.createObjectStore('rows', { keyPath: 'id' }).createIndex('of', 'of'); },
  });
  for (const id of [1, 2, 3]) await db.put('rows', { id, of: id === 2 ? 'other' : 'this' });
  const read = async (rows: { value: { id: number }; continue: () => Promise<any> } | null) => {
    const seen = [];
    for (let row = rows; row; row = await row.continue()) seen.push(row.value.id);
    return seen;
  };
  expect(await read(await db.transaction('rows').store.openCursor())).toEqual([1, 2, 3]);
  expect(await read(await db.transaction('rows').store.index('of').openCursor('this'))).toEqual([1, 3]);
  expect(await read(await db.transaction('rows').store.openCursor(9))).toEqual([]);
  db.close();
});
