import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let stored: Map<string, string>;
let full: boolean;

beforeEach(() => {
  stored = new Map();
  full = false;
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (full) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        stored.set(key, value);
      },
      removeItem: (key: string) => { stored.delete(key); },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

// every window loads its own copy of the module over the same storage.
async function openWindow() {
  vi.resetModules();
  return import('../sessionStore');
}
const commands = (store: { getState: () => { commandHistory: string[] } }) => store.getState().commandHistory;

it('keeps the commands of a project apart from other projects and the shared list', async () => {
  const first = await openWindow();
  first.useSessionStore.getState().addToHistory('shared');
  first.projectSession('a').getState().addToHistory('s main');
  first.projectSession('b').getState().addToHistory('iz');
  const next = await openWindow();
  expect(commands(next.projectSession('a'))).toEqual(['s main']);
  expect(commands(next.projectSession('b'))).toEqual(['iz']);
  expect(commands(next.useSessionStore)).toEqual(['shared']);
});

it('keeps the commands that another window added, newest first', async () => {
  const [one, two] = [await openWindow(), await openWindow()];
  for (const pick of [(window: typeof one) => window.projectSession('a'), (window: typeof one) => window.useSessionStore]) {
    const [a, b] = [pick(one), pick(two)];
    a.getState().addToHistory('i');
    b.getState().addToHistory('iS');
    a.getState().addToHistory('iz');
    b.getState().addToHistory('i');
    expect(commands(pick(await openWindow()))).toEqual(['i', 'iz', 'iS']);
  }
});

it('leaves nothing behind for a deleted project', async () => {
  const window = await openWindow();
  window.projectSession('a').getState().addToHistory('s main');
  window.projectSession('b').getState().addToHistory('iz');
  window.forgetProjectSession('a');
  expect([...stored].flat().join()).not.toContain('s main');
  expect(commands(window.projectSession('b'))).toEqual(['iz']);
});

it('keeps commands that could not be stored, newest first, for every view of the project', async () => {
  const window = await openWindow();
  window.projectSession('a').getState().addToHistory('i');
  full = true;
  for (const command of ['iS', 'iz']) {
    expect(() => window.projectSession('a').getState().addToHistory(command)).toThrow('quota');
  }
  expect(commands(window.projectSession('a'))).toEqual(['iz', 'iS', 'i']);
  full = false;
  window.projectSession('a').getState().addToHistory('ii');
  expect(commands((await openWindow()).projectSession('a'))).toEqual(['ii', 'iz', 'iS', 'i']);
});
