import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { toast } from '@/lib/toast';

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
afterEach(() => {
  toast.dismiss();
  vi.unstubAllGlobals();
});

async function openWindow() {
  vi.resetModules();
  return (await import('../settingsStore')).useSettingsStore;
}

it('gives settings saved by an earlier version the new defaults', async () => {
  stored.set('rzweb-settings', JSON.stringify({ state: { theme: 'nord', terminalFontSize: 18 }, version: 1 }));
  expect((await openWindow()).getState()).toMatchObject({
    theme: 'nord', terminalFontSize: 18, terminalHistory: 'project', terminalScreenReader: false,
  });
});

it('applies a setting that the browser cannot save and says so once', async () => {
  const store = await openWindow();
  full = true;
  store.getState().setTerminalFontSize(20);
  store.getState().setTerminalHistory('shared');
  expect(store.getState()).toMatchObject({ terminalFontSize: 20, terminalHistory: 'shared' });
  const { useMessages } = await import('@/lib/toast');
  expect(useMessages.getState().notices).toMatchObject([{ kind: 'error', title: 'Settings not saved' }]);
  full = false;
  store.getState().setTerminalFontSize(16);
  expect((await openWindow()).getState()).toMatchObject({ terminalFontSize: 16, terminalHistory: 'shared' });
});
