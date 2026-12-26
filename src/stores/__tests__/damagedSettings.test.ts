import { afterEach, beforeEach, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const wrong: unknown[] = [null, '', 'x', -1, 0, 1e9, true, {}, [], [null], ['x'], { x: null }];
const later = new Date(Date.now() + 864e5).toISOString();
const link = { id: 'a', remove: 'b', name: 'c', until: later };
const script = { id: 'a', name: 'a.rz', content: 'aaa', updatedAt: 5 };
const extension = { name: 'a', version: '1', access: ['records'], hashes: ['b'], on: true };

// what a store keeps after someone used each part of it.
const kept: Record<string, Row> = {
  'rzweb-settings': {
    theme: 'nord', density: 'large', codeSize: 16, codeFont: 'Courier', firstView: 'hex', letterKeys: false, terminalFontSize: 18, terminalScrollback: 5000,
    terminalAutocompleteMinChars: 3, terminalAutocompleteMaxResults: 20, terminalHistory: 'shared', terminalScreenReader: true, analysisDepth: 3, ioCache: false,
    maxOutputSizeMb: 32, showLineNumbers: false, showBytes: false, showSourceLines: true, hexColumns: 16, hexText: false, cacheVersions: false, noAnalysis: true, openWritable: true, startScript: 'own',
    symbolServers: { elf: 'https://a.test' }, sidebarOpen: false, inspectorOpen: true, drawerOpen: true, marksOpen: true,
    docks: { functions: 300, inspector: 320, drawer: 210, sheet: 90 }, columnWidths: { Strings: { Text: 40 } }, librarySort: { by: 'name', descending: false },
  },
  'rzweb-online': { key: 'rzw_a', links: [link, { ...link, id: 'second' }] },
  'rzweb-scripts': { scripts: [script, { ...script, id: 'second', name: 'b.rz' }] },
  'rzweb-extensions': { enabled: false, known: [extension, { ...extension, name: 'second' }] },
  'rzweb-assistant': {
    provider: 'openai', address: 'https://a.test/v1', key: 'k', workspace: 'w', model: { id: 'm', name: 'M', context: 9, largestAnswer: 5, tools: true }, keep: true, told: ['a.test'],
  },
};
const versions: Record<string, number> = { 'rzweb-settings': 1, 'rzweb-assistant': 1 };

function* damaged(value: Row, path: string[] = []): Generator<[place: string, value: Row]> {
  for (const [key, old] of Object.entries(value)) {
    const place = [...path, key];
    for (const next of wrong) yield [`${place.join('.')} = ${JSON.stringify(next)}`, { ...value, [key]: next }];
    const inner = Array.isArray(old) ? old[0] : old;
    if (inner && typeof inner === 'object')
      for (const [name, changed] of damaged(inner as Row, place)) yield [name, { ...value, [key]: Array.isArray(old) ? [changed, ...old.slice(1)] : changed }];
  }
}

const stored = new Map<string, string>();
beforeEach(() => {
  stored.clear();
  const localStorage = {
    getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); }, removeItem: (key: string) => { stored.delete(key); },
  };
  vi.stubGlobal('localStorage', localStorage);
  vi.stubGlobal('window', { localStorage, addEventListener: () => undefined });
});
afterEach(() => { vi.unstubAllGlobals(); });

async function stores() {
  vi.resetModules();
  const [{ useSettingsStore }, { useOnlineStore }, { useScriptStore }, { useExtensionStore }, { useSetup, setupOf }] = await Promise.all([
    import('../settingsStore'), import('../onlineStore'), import('../scriptStore'), import('../extensionStore'), import('../../lib/assistant/setupStore')]);
  return { byName: { 'rzweb-settings': useSettingsStore, 'rzweb-online': useOnlineStore, 'rzweb-scripts': useScriptStore, 'rzweb-extensions': useExtensionStore, 'rzweb-assistant': useSetup }, setupOf };
}
type Stores = Awaited<ReturnType<typeof stores>>;

// what the page does with the values when it is drawn.
const uses: Record<string, (all: Stores) => void> = {
  'rzweb-settings': ({ byName: { 'rzweb-settings': store } }) => {
    const all = store.getState();
    for (const size of [all.codeSize, all.terminalFontSize, all.terminalScrollback, all.maxOutputSizeMb, all.docks.functions, all.docks.inspector, all.docks.drawer])
      expect(size).toBeTypeOf('number');
    expect([all.codeSize >= 11, all.codeSize <= 18, all.maxOutputSizeMb > 0, all.docks.functions < 1e5, all.analysisDepth > 0]).not.toContain(false);
    expect(['compact', 'normal', 'large']).toContain(all.density);
    expect(['name', 'format', 'functions', 'size', 'opened']).toContain(all.librarySort.by);
    for (const width of Object.values(all.columnWidths.Strings ?? {})) expect(width).toBeTypeOf('number');
    for (const address of Object.values(all.symbolServers)) expect(address).toBeTypeOf('string');
    all.codeFont.trim();
    all.setSymbolServer('pdb', 'https://b.test');
    all.setColumnWidth('Strings', 'Text', 50);
    all.setDock('drawer', 250);
    all.toggleSidebar();
  },
  'rzweb-online': ({ byName: { 'rzweb-online': store } }) => {
    const { key, links } = store.getState();
    key?.slice(0, 8);
    for (const { id, remove, name, until } of links) expect([id, remove, name].every(value => typeof value === 'string') && Date.parse(until) > 0).toBe(true);
    if (kept['rzweb-online'].links !== links) store.getState().dropLink('second');
  },
  'rzweb-scripts': ({ byName: { 'rzweb-scripts': store } }) => {
    for (const row of store.getState().scripts) expect([row.id.trim(), row.name.trim(), row.content.trim(), new Date(row.updatedAt).toISOString()]).toHaveLength(4);
    store.getState().upsertScript('c.rz', 'ccc');
    store.getState().deleteScript(store.getState().scripts[0])();
  },
  'rzweb-extensions': ({ byName: { 'rzweb-extensions': store } }) => {
    for (const { name, version, access, hashes, on } of store.getState().known) {
      expect([name.trim(), version.trim(), access.join(), hashes.includes('b'), typeof on]).toHaveLength(5);
      expect(on).toBeTypeOf('boolean');
    }
    store.getState().turn('second', false);
  },
  'rzweb-assistant': ({ byName: { 'rzweb-assistant': store }, setupOf }) => {
    const all = store.getState();
    all.told.includes('a.test');
    [all.address, all.key, all.workspace].forEach(value => value.trim());
    const setup = setupOf(all);
    if (setup) expect([setup.model.id.trim(), setup.model.name.trim(), (setup.model.context ?? 0) >= 0]).toHaveLength(3);
  },
};

const put = (name: string, state: unknown) => stored.set(name, JSON.stringify({ state, version: versions[name] ?? 0 }));

it.each(Object.keys(kept) as (keyof Stores['byName'])[])('%s: a damaged value does not break the page, the others stay', async name => {
  put(name, kept[name]);
  const all = await stores();
  const store = all.byName[name] as Stores['byName']['rzweb-settings'];
  expect(JSON.parse(JSON.stringify(store.getState()))).toEqual(name === 'rzweb-assistant' ? { ...kept[name], signedIn: false } : kept[name]);
  const first = { ...store.getInitialState() };
  let changes = 0;
  for (const [place, state] of [...damaged(kept[name]), ...wrong.map((value): [string, unknown] => ['all = ' + JSON.stringify(value), value])]) {
    changes++;
    store.setState(first as never, true);
    put(name, state);
    await store.persist.rehydrate();
    const now = JSON.parse(JSON.stringify(store.getState())) as Row;
    const key = place.split(/[.\s]/)[0];
    for (const [other, value] of Object.entries(kept[name])) if (key !== other && key !== 'all') expect(now[other], `${place}: ${other}`).toEqual(value);
    // of a list only the damaged row is lost.
    if (/^\w+\./.test(place) && Array.isArray(kept[name][key])) expect(now[key], place).toContainEqual((kept[name][key] as unknown[])[1]);
    try {
      uses[name](all);
    } catch (error) {
      throw new Error(place, { cause: error });
    }
  }
  expect(changes).toBeGreaterThan(20);
});

it('keeps the text of a script whose row is damaged', async () => {
  put('rzweb-scripts', { scripts: [null, { content: 'mine' }, script] });
  const { byName: { 'rzweb-scripts': store } } = await stores();
  expect(store.getState().scripts).toEqual([{ id: 'damaged-1', name: 'Untitled', content: 'mine', updatedAt: 0 }, script]);
});
