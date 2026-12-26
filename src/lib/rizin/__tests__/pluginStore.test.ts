import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { keepPlugin, ownPlugins, pluginsInUse, removePlugin, turnPlugin } from '../pluginStore';

const plugin = (name: string, ...data: number[]) => ({ name, data: Uint8Array.from(data) });
const names = async (rows: ReturnType<typeof ownPlugins>) => (await rows).map(({ name }) => name);

afterEach(() => vi.unstubAllGlobals());

it('keeps plugins, leaves out the ones that are switched off and forgets removed ones', async () => {
  await keepPlugin(plugin('b.so', 1));
  await keepPlugin(plugin('a.so', 2));
  expect(await names(pluginsInUse())).toEqual(['a.so', 'b.so']);
  await turnPlugin('a.so', false);
  expect(await names(ownPlugins())).toEqual(['a.so', 'b.so']);
  expect(await names(pluginsInUse())).toEqual(['b.so']);
  // a new version takes the place of the old one and is on.
  await keepPlugin(plugin('a.so', 3));
  expect((await pluginsInUse()).map(({ data }) => [...data])).toEqual([[3], [1]]);
  await removePlugin('a.so');
  await turnPlugin('a.so', true);
  expect(await names(ownPlugins())).toEqual(['b.so']);
});

it('starts an engine without plugins where the browser keeps nothing', async () => {
  vi.resetModules();
  vi.stubGlobal('indexedDB', undefined);
  const store = await import('../pluginStore');
  expect(await store.pluginsInUse()).toEqual([]);
});
