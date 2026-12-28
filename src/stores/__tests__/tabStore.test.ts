import { beforeEach, expect, it } from 'vitest';
import { tabName, useTabStore } from '../tabStore';
import type { LoadedFile } from '../fileStore';
import { noTrail, visit, type Place } from '@/lib/rizin/navigation';
import { projectSession } from '../sessionStore';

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

it('opens a project with the pane that it had, but not with a comparison, and keeps nothing of a private one', () => {
  const pane = () => useTabStore.getState().tabs[0].companion;
  const again = (next: LoadedFile) => {
    reset();
    openTab(next);
    return pane();
  };
  const { setCompanion } = useTabStore.getState();
  openTab(file('a', 'tiny'));
  expect(pane()).toBeUndefined();
  setCompanion('a', 'hex');
  expect(again(file('a', 'tiny'))).toBe('hex');
  setCompanion('a', 'comparison');
  expect(again(file('a', 'tiny'))).toBe('hex');
  expect(again(file('b', 'tiny'))).toBeUndefined();
  setCompanion('a', 'none');
  const secret = { ...file('p', 'tiny'), temporary: true };
  expect(again(secret)).toBeUndefined();
  setCompanion('p', 'hex');
  expect(again(secret)).toBeUndefined();
});

it('opens a project at the places of both panes, and nothing that cannot be shown', () => {
  const { updateTab, setCompanion } = useTabStore.getState();
  const again = (id: string) => {
    reset();
    openTab(file(id, 'tiny'));
    return useTabStore.getState().tabs[0];
  };
  const at = (view: Place['view'], address: number, offset = 0): Place => ({ view, address, listing: { address }, offset, filter: '' });
  openTab(file('s', 'tiny'));
  updateTab('s', { trail: visit(visit(noTrail, at('disasm', 16)), at('strings', 32, 7)) });
  setCompanion('s', 'decompiler');
  updateTab('s', { pane: visit(noTrail, at('disasm', 64)) });
  expect(again('s')).toMatchObject({ companion: 'decompiler', trail: { places: [at('strings', 32, 7)], index: 0 }, pane: { places: [at('disasm', 64)], index: 0 } });
  updateTab('s', { pane: undefined });
  expect(again('s').pane).toBeUndefined();
  setCompanion('s', 'hex', 48);
  expect(again('s').pinnedOffset).toBe(48);
  updateTab('s', { trail: visit(noTrail, at('assistant', 80)) });
  expect(again('s').trail.places).toEqual([at('strings', 32, 7)]);

  for (const damaged of [{ ...at('hex', 1), view: 'gone' }, { ...at('hex', 1), address: 'x' }, { ...at('hex', 1), listing: undefined }, at('hex', 1, -1), { ...at('hex', 1), filter: 3 }, null]) {
    projectSession('s').setState({ screen: { main: damaged as Place, pinnedOffset: -4 } });
    expect(again('s')).toMatchObject({ trail: noTrail, pinnedOffset: undefined });
  }
});
