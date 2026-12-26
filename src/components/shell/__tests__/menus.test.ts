import { expect, it, vi } from 'vitest';
import type { MenuItem } from '@/components/ui/Menu';
import { KEYS, keyText } from '@/lib/shortcuts';
import { VIEWS } from '@/lib/views';
import { addressEntries, commandsOf, menusOf, PANES, VIEW_GROUPS, type LineActions, type Page } from '../menus';
import { PLACES, placeOf, viewIn } from '../smallPlaces';

const act = new Proxy<Page['act']>({} as Page['act'], { get: (made, name) => Reflect.get(made, name) ?? (Reflect.set(made, name, vi.fn()), Reflect.get(made, name)) });
const page = (change: Partial<Page> = {}): Page => ({
  failed: false, temporary: false, small: false, tabs: { open: 1, most: 8 }, writable: false,
  busy: { locking: false, saving: false, exporting: false, snapshot: false }, binary: 'as in the original file', hits: 0, finds: true, edits: { undo: true, redo: false },
  views: VIEWS, view: 'disasm', pane: 'none', shown: { functions: true, inspector: false, drawer: false }, steps: { back: true, forward: false },
  address: '0x1000', marked: false, marks: [{ name: 'start', address: 0x1000 }], recent: [{ index: 3, name: 'main', where: '0x1000' }], entry: '0x1000',
  analysis: { running: false, cancelling: false, unfinished: true, stuck: false }, appearance: { theme: 'system', density: 'normal' }, columns: { addresses: true, bytes: false, source: false }, act, ...change,
});
const all = (change?: Partial<Page>) => commandsOf(menusOf(page(change)));
const find = (label: string, change?: Partial<Page>) => all(change).find(command => command.label === label) as MenuItem;

it('has every command of the earlier toolbar under its name', () => {
  const names = new Set(all().map(({ label }) => label));
  for (const name of ['Back to home', 'Unlock editing', 'Save binary', 'Save project', 'Snapshot this project', 'Search workspace', 'Run analysis',
    'Compare analysis', 'Project history', 'Open project file', 'Settings', 'Open another binary', 'Export without file', 'Export v1', 'Export .rzdb', 'Open in another way',
    'Previous address', 'Next address', 'Bookmark address', 'Inspect mapped bytes', 'Close tab', 'Reset layout', 'Keyboard shortcuts']) expect(names).toContain(name);
  expect(find('Lock editing', { writable: true })).toBeDefined();
  expect(find('Remove bookmark', { marked: true })).toBeDefined();
});

it('lists every view and every kind of second pane once', () => {
  expect([...VIEW_GROUPS.flat()].sort()).toEqual(VIEWS.map(({ id }) => id).sort());
  const view = menusOf(page()).find(({ label }) => label === 'View')!.entries();
  expect(view.filter(entry => entry?.choice).map(entry => entry!.label).sort()).toEqual(VIEWS.map(({ title }) => title).sort());
  expect(view.filter(entry => entry?.checked && entry.choice).map(entry => entry!.label)).toEqual(['Disasm']);
  const panes = view.find(entry => entry?.label === 'Second pane')!.items!();
  expect(panes).toHaveLength(PANES.length + 1);
  expect(panes.filter(entry => entry!.checked).map(entry => entry!.label)).toEqual(['Single pane']);
});

it('says why a command cannot be used', () => {
  const closed = 'The file is still opening.';
  const stillThere = all({ closed }).filter(({ blocked }) => blocked === undefined).map(({ label }) => label);
  expect(stillThere).toEqual(['Open another binary', 'Open project file', 'Close tab', 'Back to home', ...VIEW_GROUPS.flat().map(id => VIEWS.find(view => view.id === id)!.title),
    'Function list', 'Inspector', 'Follow the system', 'Rizin Dark', 'Midnight', 'Nord', 'Dracula', 'Carbon', 'High Contrast Dark', 'Rizin Light', 'Solarized Light', 'High Contrast Light',
    'Compact', 'Normal', 'Large', 'Addresses', 'Bytes', 'Source lines', 'Reset layout', 'Address or name', 'Settings', 'Keyboard shortcuts', 'Formats and processors', 'Engine report', 'Report a problem', 'Licenses']);
  expect(find('Save project', { closed }).blocked).toBe(closed);
  expect(find('Open another binary', { tabs: { open: 3, most: 3 } }).blocked).toBe('Up to 3 binaries can be open at once.');
  expect(find('Project history', { closed, failed: true }).blocked).toBeUndefined();
  for (const name of ['Snapshot this project', 'Project history', 'Compare analysis', 'Open in another way'])
    expect(find(name, { temporary: true }).blocked).toBe('A private tab is never stored.');
  expect(find('Project history', { temporary: true, failed: true, closed }).blocked).toBeDefined();
  expect(find('Export v1', { placed: 'The older format cannot store where this file was loaded.' }).blocked).toContain('older format');
  expect(find('Undo byte edit').blocked).toBe('Unlock editing first.');
  expect([find('Undo byte edit', { writable: true }).blocked, find('Redo byte edit', { writable: true }).blocked]).toEqual([undefined, 'There is no byte edit to redo.']);
  expect([find('Previous address').blocked, find('Next address').blocked]).toEqual([undefined, 'This is the last place.']);
  expect([find('Find in this view').blocked, find('Find in this view', { finds: false }).blocked]).toEqual([undefined, 'This view has no search of its own.']);
  expect([find('Hide search hits').blocked, find('Hide search hits', { hits: 3 }).blocked]).toEqual(['The band shows none.', undefined]);
  for (const name of ['Attach debug file', 'Find debug file'])
    expect([find(name).blocked, find(name, { bare: 'raw' }).blocked]).toEqual([undefined, 'raw']);
  expect(find('Source lines', { bare: 'raw' }).blocked).toContain('detected processor');
});

it('offers the step that fits the analysis', () => {
  const running = { running: true, cancelling: false, unfinished: true, stuck: true };
  expect(find('Continue analysis')).toBeDefined();
  expect(find('Continue analysis', { analysis: { ...running, running: false, unfinished: false } }).blocked).toBe('Every stage has finished.');
  expect(find('Continue analysis', { analysis: running })).toBeUndefined();
  expect(find('Cancel analysis', { analysis: running }).blocked).toBeUndefined();
  expect(find('Cancel analysis', { analysis: { ...running, cancelling: true } }).blocked).toBeDefined();
  expect(find('Run analysis', { analysis: running }).blocked).toBe('The analysis is still running.');
});

it('runs what it says', () => {
  find('Export .rzdb').run!();
  expect(act.saveProject).toHaveBeenCalledWith('raw');
  find('start').run!();
  expect(act.goTo).toHaveBeenCalledWith(0x1000);
  find('main').run!();
  expect(act.revisit).toHaveBeenCalledWith(3);
  find('Nord').run!();
  expect(act.appearance).toHaveBeenCalledWith({ theme: 'nord' });
  find('Run a Rizin command').run!();
  expect(act.search).toHaveBeenCalledWith('>');
});

it('has an entry for every key of the page and of the code', () => {
  const keys = new Set(all().map(command => command.keys));
  // the others are the panes themselves, a second way to the search field and two views, which have entries of their own.
  expect((Object.keys(KEYS) as (keyof typeof KEYS)[]).filter(name => !keys.has(keyText(KEYS[name])))).toEqual(['pane', 'goTo', 'graph', 'decompiler']);
});

it('gives no two commands of a menu the same name', () => {
  const names = all({ marks: [], recent: [] }).map(({ menu, label }) => menu + ': ' + label);
  expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([]);
});

it('leaves out what a small screen has no room for', () => {
  const names = all({ small: true }).map(({ label }) => label);
  expect(all().filter(({ menu, label }) => menu === 'Second pane' || !names.includes(label)).map(({ label }) => label))
    .toEqual(['Single pane', 'Disasm', 'Decompiler', 'Graph', 'Hex', 'Terminal', 'Assistant', 'Comparison', 'Terminal drawer']);
  expect(all({ small: true }).filter(({ menu }) => menu === 'Second pane')).toEqual([]);
  for (const { title } of VIEWS) expect(names).toContain(title);
});

it('starts the actions of a row with the ones that fit below the view', () => {
  const first = (leads?: number | null) => addressEntries(page(), leads).filter(entry => entry !== null).slice(0, 3).map(({ label, blocked }) => [label, blocked]);
  expect(first(0x2040)).toEqual([['Go to 0x2040', undefined], ['References', undefined], ['Comment', undefined]]);
  // the row keeps its width where there is nothing to follow.
  expect(first(null)).toEqual([['Go to target', 'This line leads nowhere.'], ['References', undefined], ['Comment', undefined]]);
  expect(first().map(([label]) => label)).toEqual(['References', 'Comment', 'Rename']);
  addressEntries(page(), 0x2040)[0]!.run!();
  expect(act.goTo).toHaveBeenCalledWith(0x2040);
});

it('adds what the row of a listing knows to the menu of its address', () => {
  const row = (change: Partial<LineActions> = {}): LineActions => ({
    targets: [{ to: 0x2040, name: 'sym.next' }], follow: vi.fn(), beside: { label: 'Open in second pane', open: vi.fn() }, comment: vi.fn(),
    highlight: [{ label: 'No highlight' }], copy: { label: 'Copy instruction' }, ...change,
  });
  const labels = (change?: Partial<LineActions>) => addressEntries({ ...page(), act: { ...page().act, decode: vi.fn() } }, undefined, row(change)).map(entry => entry?.label ?? '');
  expect(labels()).toEqual(['Go to 0x2040', 'Open in second pane', 'References', 'Comment', '', 'Rename', 'Set type', 'Highlight', 'Bookmark address', '',
    'Show in hex', 'Decode overrides', 'Evaluate from here', 'Ask about this', '', 'Copy address', 'Copy instruction', '', 'Inspector']);
  // a phone has no second pane, and its bar shows the first three.
  expect(labels({ beside: undefined }).slice(0, 3)).toEqual(['Go to 0x2040', 'References', 'Comment']);
  expect(labels({ targets: [], select: { label: 'Select from 0x1000 to here' } })).toEqual(expect.arrayContaining(['Go to target', 'Select from 0x1000 to here']));
  // a line that is no instruction itself opens its own one where nothing else is behind it.
  const decompiled = { first: { label: 'Open instruction' }, highlight: undefined };
  expect(labels(decompiled).slice(0, 4)).toEqual(['Open instruction', 'Go to 0x2040', 'Open in second pane', 'References']);
  expect(labels({ ...decompiled, targets: [] }).slice(0, 3)).toEqual(['Open instruction', 'Open in second pane', 'References']);
  const alone = row({ ...decompiled, targets: [] });
  addressEntries(page(), undefined, alone).find(entry => entry?.label === 'Open in second pane')!.run!();
  expect(alone.beside!.open).toHaveBeenCalledWith(0x1000);
  expect(labels(decompiled)).not.toContain('Highlight');
  const several = row({ targets: [{ to: 0x2040 }, { to: 0x3000, name: 'obj.table' }] });
  const all = addressEntries(page(), undefined, several).find(entry => entry?.label === 'All targets')!.items!();
  expect(all.map(entry => [entry!.label, entry!.hint])).toEqual([['0x2040', undefined], ['0x3000', 'obj.table']]);
  all[1]!.run!();
  expect(several.follow).toHaveBeenCalledWith(0x3000);
  // the names in the text of a line are beside the name of its address.
  expect(labels()).not.toContain('Rename in this line');
  const renames = [{ label: 'var_ch', run: vi.fn() }];
  expect(labels({ renames }).slice(5, 8)).toEqual(['Rename', 'Rename in this line', 'Set type']);
  expect(addressEntries(page(), undefined, row({ renames })).find(entry => entry?.label === 'Rename in this line')!.items!()).toEqual(renames);
  const own = row();
  const entries = addressEntries(page(), undefined, own);
  entries.find(entry => entry?.label === 'Open in second pane')!.run!();
  entries.find(entry => entry?.label === 'Comment')!.run!();
  expect(own.beside!.open).toHaveBeenCalledWith(0x2040);
  expect(own.comment).toHaveBeenCalled();
  expect(act.comment).not.toHaveBeenCalled();
});

it('gives every view one place of a small screen, which opens what it showed last', () => {
  expect(PLACES.flatMap(({ views }) => views).sort()).toEqual(VIEWS.map(({ id }) => id).sort());
  expect(placeOf('hex').id).toBe('code');
  expect([viewIn('data', {}), viewIn('data', { data: 'sections' }), viewIn('terminal', { data: 'sections' })]).toEqual(['strings', 'sections', 'terminal']);
});

it('offers the online server only where there is one', () => {
  const names = ['Share a link', 'Send to the online server', 'Analyze on the online server'];
  vi.stubEnv('VITE_ONLINE_SERVER_URL', '');
  expect(names.map(name => find(name))).toEqual([undefined, undefined, undefined]);
  vi.stubEnv('VITE_ONLINE_SERVER_URL', 'https://server.test');
  for (const name of names) {
    expect(find(name).blocked).toBeUndefined();
    expect(find(name, { temporary: true }).blocked).toBe('A private tab is never stored.');
    expect(find(name, { closed: 'The file is still opening.' }).blocked).toBe('The file is still opening.');
  }
  expect(find(names[2], { analysis: { running: true, cancelling: false, unfinished: true, stuck: false } }).blocked).toBe('The analysis is still running.');
  vi.unstubAllEnvs();
});
