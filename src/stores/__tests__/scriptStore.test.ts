import { afterEach, beforeEach, expect, it, vi } from 'vitest';

type Scripts = (typeof import('../scriptStore'))['useScriptStore'];

let stored: Map<string, string>;
let full: boolean;

beforeEach(() => {
  stored = new Map();
  full = false;
  vi.stubGlobal('window', {
    addEventListener: () => {},
    localStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (full) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        stored.set(key, value);
      },
      removeItem: (key: string) => stored.delete(key),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

// every window loads its own copy of the module over the same storage.
async function openWindow(): Promise<Scripts> {
  vi.resetModules();
  return (await import('../scriptStore')).useScriptStore;
}

const find = (window: Scripts, name: string) => window.getState().scripts.find((script) => script.name === name)!;
const saved = (window: Scripts, name: string) => find(window, name)?.content;

it('keeps what another window saved', async () => {
  const [a, b] = [await openWindow(), await openWindow()];
  a.getState().upsertScript('triage.rz', 'i');
  b.getState().upsertScript('other.rz', 'iS');
  a.getState().deleteScript(find(a, 'strings.rz'));
  const next = await openWindow();
  expect(saved(next, 'triage.rz')).toBe('i');
  expect(saved(next, 'other.rz')).toBe('iS');
  expect(saved(next, 'strings.rz')).toBeUndefined();
});

it('keeps both texts when two windows edit the same script', async () => {
  const [a, b] = [await openWindow(), await openWindow()];
  const opened = find(b, 'overview.rz');
  a.getState().upsertScript('overview.rz', 'from a', opened);
  const copy = b.getState().upsertScript('overview.rz', 'from b', opened);
  expect(copy.id).not.toBe(opened.id);
  expect(copy.name).toBe('overview 2.rz');
  const next = await openWindow();
  expect(saved(next, 'overview.rz')).toBe('from a');
  expect(saved(next, 'overview 2.rz')).toBe('from b');
});

it('keeps two unnamed scripts apart', async () => {
  const store = await openWindow();
  store.getState().upsertScript('', 'first');
  store.getState().upsertScript('  ', 'second');
  expect(saved(store, 'Untitled')).toBe('first');
  expect(saved(store, 'Untitled 2')).toBe('second');
});

it('numbers a taken name before its extension, which picks the language', async () => {
  const store = await openWindow();
  const before = saved(store, 'overview.rz');
  expect(store.getState().upsertScript('overview.rz', 'uploaded').name).toBe('overview 2.rz');
  expect(store.getState().upsertScript('overview.rz', 'again').name).toBe('overview 3.rz');
  expect(store.getState().upsertScript('.rz', 'hidden').name).toBe('.rz');
  expect(store.getState().upsertScript('.rz', 'hidden').name).toBe('.rz 2');
  expect(saved(store, 'overview.rz')).toBe(before);
});

it('renames and updates the open script in place', async () => {
  const store = await openWindow();
  const first = store.getState().upsertScript('a.rz', 'one');
  const count = store.getState().scripts.length;
  const second = store.getState().upsertScript('b.rz', 'two', first);
  expect(second.id).toBe(first.id);
  expect(saved(store, 'a.rz')).toBeUndefined();
  expect(saved(store, 'b.rz')).toBe('two');
  expect(store.getState().upsertScript('strings.rz', 'three', second).name).toBe('strings 2.rz');
  expect(store.getState().scripts).toHaveLength(count);
});

it('does not list a script the browser refused to store', async () => {
  const store = await openWindow();
  const before = store.getState().scripts;
  full = true;
  expect(() => store.getState().upsertScript('big.rz', 'x')).toThrow('quota');
  expect(store.getState().scripts).toEqual(before);
  expect(() => store.getState().deleteScript(find(store, 'strings.rz'))).toThrow('quota');
  expect(saved(store, 'strings.rz')).toBeDefined();
  full = false;
  store.getState().upsertScript('small.rz', 'y');
  expect(saved(await openWindow(), 'small.rz')).toBe('y');
  expect(saved(await openWindow(), 'big.rz')).toBeUndefined();
});

it('puts a deleted script back where it was', async () => {
  const [a, b] = [await openWindow(), await openWindow()];
  const names = a.getState().scripts.map((script) => script.name);
  const restore = a.getState().deleteScript(find(a, 'strings.rz'));
  b.getState().upsertScript('later.rz', 'i');
  restore();
  const next = await openWindow();
  expect(next.getState().scripts.map((script) => script.name).filter((name) => name !== 'later.rz')).toEqual(names);
  expect(saved(next, 'later.rz')).toBe('i');
  expect(saved(next, 'strings.rz')).toContain('izzq');
});

it('puts a deleted script back beside the one saved in its place', async () => {
  const store = await openWindow();
  const opened = find(store, 'strings.rz');
  const restore = store.getState().deleteScript(opened);
  store.getState().upsertScript('strings.rz', 'still open', opened);
  restore();
  expect(saved(store, 'strings.rz')).toBe('still open');
  expect(saved(store, 'strings 2.rz')).toContain('izzq');
  const { scripts } = store.getState();
  expect(new Set(scripts.map((script) => script.id)).size).toBe(scripts.length);
});
