import { beforeEach, expect, it } from 'vitest';
import { tabName, useTabStore } from '../tabStore';
import type { LoadedFile } from '../fileStore';

const file = (id: string, name: string) => ({ id, name, data: new Uint8Array(), size: 0, loadedAt: 0 }) as LoadedFile;
const { openTab, closeTab, replaceProject, reset } = useTabStore.getState();
const names = () => useTabStore.getState().tabs.map(tabName);

beforeEach(reset);

it('tells open files with the same name apart, and keeps their names while others close', () => {
  for (const id of ['a', 'b', 'c']) openTab(file(id, 'libz.so'));
  openTab(file('d', 'tiny'));
  expect(names()).toEqual(['libz.so', 'libz.so (2)', 'libz.so (3)', 'tiny']);
  openTab(file('b', 'libz.so'));
  closeTab('a');
  expect(names()).toEqual(['libz.so (2)', 'libz.so (3)', 'tiny']);
  openTab(file('e', 'libz.so'));
  expect(names()).toEqual(['libz.so (2)', 'libz.so (3)', 'tiny', 'libz.so']);
});

it('names a copy that takes the place of a project', () => {
  openTab(file('a', 'tiny'));
  openTab(file('b', 'tiny'));
  replaceProject('b', file('c', 'tiny'));
  expect(names()).toEqual(['tiny', 'tiny (2)']);
  replaceProject('c', file('d', 'fork'));
  replaceProject('a', file('e', 'other'));
  expect(names()).toEqual(['other', 'fork']);
});
