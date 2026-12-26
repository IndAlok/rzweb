import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const deny = (name: string) => () => { throw new DOMException('Not here.', name); };
const places = {
  refused: { get localStorage() { return deny('SecurityError')(); } },
  full: { localStorage: { getItem: () => null, setItem: deny('QuotaExceededError'), removeItem: () => undefined } },
  missing: { localStorage: null },
};

beforeEach(() => { vi.resetModules(); });
afterEach(() => { vi.unstubAllGlobals(); });

it.each(Object.keys(places) as (keyof typeof places)[])('works where the storage of the site is %s', async place => {
  vi.stubGlobal('window', { addEventListener: () => undefined });
  Object.defineProperties(window, Object.getOwnPropertyDescriptors(places[place]));
  const silent = vi.spyOn(console, 'warn');
  const { useScriptStore, useSettingsStore } = await import('..');
  useSettingsStore.getState().setCodeSize(16);
  expect(useSettingsStore.getState().codeSize).toBe(16);
  // the editor keeps the text and says that it was not saved.
  const { scripts } = useScriptStore.getState();
  expect(() => useScriptStore.getState().upsertScript('mine', 'aaa')).toThrow();
  expect(useScriptStore.getState().scripts).toEqual(scripts);
  const { useExtensionStore } = await import('../extensionStore');
  const { useMessages } = await import('@/lib/toast');
  useMessages.setState({ notices: [] });
  useExtensionStore.getState().setEnabled(false);
  expect(useExtensionStore.getState().enabled).toBe(false);
  expect(useMessages.getState().notices.map(({ title }) => title)).toEqual(place === 'full' ? ['Settings not saved'] : []);
  expect(silent).not.toHaveBeenCalled();
});

it.each([['refused', false], ['missing', false], ['full', true]] as const)('knows whether settings are kept: %s', async (place, kept) => {
  vi.stubGlobal('window', {});
  Object.defineProperties(window, Object.getOwnPropertyDescriptors(places[place]));
  const { keepsSettings } = await import('../siteStorage');
  expect(keepsSettings()).toBe(kept);
});
