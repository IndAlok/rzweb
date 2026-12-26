import type { TextLayout } from '../../../mcp/src/containers/hexText';
import type { BarMenu, MenuEntry, MenuItem } from '@/components/ui/Menu';
import { densities, type Appearance } from '@/lib/appearance';
import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import { address64 } from '@/lib/rizin/mappedPage';
import { onlineServer } from '@/lib/server/client';
import { allSettings, settingsPages } from '@/lib/settingNames';
import { ALT_KEY, KEYS, keyText, MOD_KEY } from '@/lib/shortcuts';
import { THEMES } from '@/lib/themes';
import { formatAddressShort } from '@/lib/utils/format';
import type { View } from '@/lib/views';
import type { Bookmark } from '@/hooks/useBookmarks';
import type { ActivePanel } from '@/stores/uiStore';
import type { Companion } from '@/stores/tabStore';
import type { NamedPlace } from './places';

type Act = () => void;

// what the page shows and can do at the moment.
export interface Page {
  // why nothing can be done with the file, for example because it is still loading.
  closed?: string;
  // the file did not open, but its history is there.
  failed: boolean;
  temporary: boolean;
  // one view at a time, without a second pane or a drawer.
  small: boolean;
  tabs: { open: number; most: number };
  writable: boolean;
  // what is running, so it is not started twice.
  busy: { locking: boolean; saving: boolean; exporting: boolean; snapshot: boolean };
  // the older format cannot hold this project.
  placed?: string;
  // whether the edited bytes were downloaded.
  binary: string;
  // the kind of text that the bytes come from.
  text?: TextLayout['form'];
  edits: { undo: boolean; redo: boolean };
  views: readonly View[];
  view: ActivePanel;
  pane: Companion;
  shown: { functions: boolean; inspector: boolean; drawer: boolean };
  steps: { back: boolean; forward: boolean };
  address: string;
  marked: boolean;
  marks: readonly Bookmark[];
  // of the last search, which the band shows.
  hits: number;
  // the view on screen has a field of its own to search in.
  finds: boolean;
  // why the file takes no debug file.
  bare?: string;
  recent: readonly NamedPlace[];
  // the entry point of the file, when it has one.
  entry: string | null;
  analysis: { running: boolean; cancelling: boolean; unfinished: boolean; stuck: boolean };
  appearance: Pick<Appearance, 'theme' | 'density'>;
  // the columns of the listing.
  columns: { addresses: boolean; bytes: boolean; source: boolean };
  act: {
    open: Act; openProject: Act; openAnotherWay: Act; saveProject: (format?: 'without-file' | 'legacy' | 'raw' | 'raw-0.9') => void; saveBinary: Act; saveText: Act;
    snapshot: Act; history: Act; closeTab: Act; home: Act;
    replay: (direction: 'undo' | 'redo') => void; lock: Act; rename: Act; comment: Act; type: Act; copyAddress: Act; copyBytes: Act; ask: Act; find: Act; references: Act; bytes: Act;
    view: (id: ActivePanel) => void; splitWith: (pane: Companion) => void; toggle: (part: 'functions' | 'inspector' | 'drawer') => void;
    appearance: (change: Partial<Pick<Appearance, 'theme' | 'density'>>) => void; column: (name: 'addresses' | 'bytes' | 'source') => void; resetLayout: Act; hideHits: Act;
    step: (by: -1 | 1) => void; search: (text?: string) => void; goTo: (address: Bookmark['address']) => void; revisit: (index: number) => void;
    entry: Act; start: Act; neighbour: (by: -1 | 1) => void; bookmark: Act; workspace: Act;
    analyze: Act; resume: Act; cancel: Act; restart: Act; analyzeOnline: Act; send: Act; share: Act; compare: Act; inspect: Act; evaluate: Act; types: Act; strings: Act; debug: Act; findDebug: Act; typeList: Act; readFormat: Act; link: Act;
    log: Act; memory: Act; settings: (section?: string, row?: string) => void; shortcuts: Act; formats: Act; problem: Act; licenses: Act;
  };
}

const line: MenuEntry = null;
const textForms = { ihex: 'Intel hex', srec: 'S-record', titxt: 'TI-TXT' };
// the listing and the hex view are used the most, so tables and tools come after them.
export const VIEW_GROUPS: readonly (readonly ActivePanel[])[] = [
  ['disasm', 'graph', 'decompiler', 'hex'],
  ['strings', 'imports', 'exports', 'sections', 'flags', 'explorer'],
  ['xrefs', 'callgraph', 'info', 'assistant'],
  ['terminal', 'scripts'],
];
export const PANES: readonly Exclude<Companion, 'none'>[] = ['disasm', 'decompiler', 'graph', 'hex', 'terminal', 'assistant', 'comparison'];

// the second pane as a menu, also at the end of the view tabs.
export const paneEntries = ({ act, views, pane, temporary }: Pick<Page, 'act' | 'views' | 'pane' | 'temporary'>): MenuEntry[] => [
  { label: 'Single pane', run: () => act.splitWith('none'), checked: pane === 'none', choice: true },
  ...PANES.map(id => ({
    label: views.find(view => view.id === id)?.title ?? 'Comparison', run: () => act.splitWith(id), checked: pane === id, choice: true,
    blocked: id === 'comparison' && temporary ? 'A private tab is never stored.' : undefined,
  })),
];
const densityNames = { compact: 'Compact', normal: 'Normal', large: 'Large' };

// how every page of the app looks.
export const appearanceEntries = ({ theme, density }: Page['appearance'], change: Page['act']['appearance']): MenuEntry[] => [
  { label: 'Theme', items: () => [{ id: 'system' as const, name: 'Follow the system' }, ...THEMES].map(({ id, name }) =>
    ({ label: name, run: () => change({ theme: id }), checked: theme === id, choice: true })) },
  { label: 'Rows and controls', items: () => densities.map(id =>
    ({ label: densityNames[id], run: () => change({ density: id }), checked: density === id, choice: true })) },
];

export function menusOf(page: Page): BarMenu[] {
  const { act, closed, busy, shown } = page;
  const online = !!onlineServer();
  const kept = closed ?? (page.temporary ? 'A private tab is never stored.' : undefined);
  const saving = closed ?? (busy.saving ? 'The project is being saved.' : undefined);
  const item = (label: string, run: Act, blocked?: string, more: Partial<MenuItem> = {}): MenuItem => ({ label, run, blocked, ...more });
  const title = (id: ActivePanel) => page.views.find(view => view.id === id)!.title;
  const change = (possible: boolean, what: string) => closed ?? (!possible ? `There is no byte edit to ${what}.` : page.writable ? undefined : 'Unlock editing first.');
  const working = page.analysis.running ? 'The analysis is still running.' : undefined;

  return [
    { label: 'File', entries: () => [
      item('Open another binary', act.open, page.tabs.open >= page.tabs.most ? `Up to ${page.tabs.most} binaries can be open at once.` : undefined, { keys: keyText(KEYS.open) }),
      item('Open project file', act.openProject, busy.saving ? saving : undefined),
      item('Open in another way', act.openAnotherWay, page.failed && !page.temporary ? undefined : kept),
      line,
      item('Save project', () => act.saveProject(), saving, { keys: keyText(KEYS.save) }),
      item('Save binary', act.saveBinary, closed ?? (busy.exporting ? 'The binary is being saved.' : undefined), { code: 'hint', hint: page.binary }),
      ...page.text ? [item(`Save as ${textForms[page.text]}`, act.saveText, closed ?? (busy.exporting ? 'The binary is being saved.' : undefined))] : [],
      { label: 'Export', items: () => [
        item('Export without file', () => act.saveProject('without-file'), saving, { hint: 'names and notes only' }),
        item('Export v1', () => act.saveProject('legacy'), saving ?? page.placed, { hint: 'for older RzWeb' }),
        item('Export .rzdb', () => act.saveProject('raw'), saving, { hint: 'for Rizin 0.10' }),
        item('Export .rzdb for 0.9', () => act.saveProject('raw-0.9'), saving, { hint: 'for Rizin 0.9' }),
      ] },
      ...online ? [item('Share a link', act.share, kept), item('Send to the online server', act.send, kept)] : [],
      line,
      item('Snapshot this project', act.snapshot, kept ?? (busy.snapshot ? 'The snapshot is being saved.' : undefined)),
      item('Project history', act.history, page.failed && !page.temporary ? undefined : kept),
      line,
      item('Close tab', act.closeTab),
      item('Back to home', act.home),
    ] },
    { label: 'Edit', entries: () => [
      item('Undo byte edit', () => act.replay('undo'), change(page.edits.undo, 'undo')),
      item('Redo byte edit', () => act.replay('redo'), change(page.edits.redo, 'redo')),
      item(page.writable ? 'Lock editing' : 'Unlock editing', act.lock, closed ?? (busy.locking ? 'The change is under way.' : undefined)),
      line,
      item('Rename', act.rename, closed, { keys: keyText(KEYS.rename) }),
      item('Comment', act.comment, closed, { keys: keyText(KEYS.comment) }),
      item('Set type', act.type, closed, { keys: keyText(KEYS.type) }),
      line,
      item('Copy address', act.copyAddress, closed, { code: 'hint', hint: page.address }),
      item('Copy bytes', act.copyBytes, closed),
      line,
      item('Find in this view', act.find, closed ?? (page.finds ? undefined : 'This view has no search of its own.'), { keys: keyText(KEYS.find) }),
    ] },
    { label: 'View', entries: () => [
      ...VIEW_GROUPS.flatMap((group, i) => [...i ? [line] : [], ...group.map(id => {
        const { digit } = page.views.find(view => view.id === id)!;
        return item(title(id), () => act.view(id), undefined, { checked: page.view === id, choice: true, keys: digit ? keyText([ALT_KEY, String(digit)]) : undefined });
      })]),
      line,
      ...page.small ? [] : [{ label: 'Second pane', blocked: closed, items: () => paneEntries(page) }],
      item('Function list', () => act.toggle('functions'), undefined, { checked: shown.functions, keys: keyText(KEYS.functions) }),
      item('Inspector', () => act.toggle('inspector'), undefined, { checked: shown.inspector, keys: keyText(KEYS.inspector) }),
      ...page.small ? [] : [item('Terminal drawer', () => act.toggle('drawer'), closed, { checked: shown.drawer, keys: keyText(KEYS.drawer) })],
      line,
      ...appearanceEntries(page.appearance, act.appearance),
      { label: 'Columns of the listing', items: () => [
        item('Addresses', () => act.column('addresses'), undefined, { checked: page.columns.addresses }),
        item('Bytes', () => act.column('bytes'), undefined, { checked: page.columns.bytes }),
        item('Source lines', () => act.column('source'), page.bare && 'Only a file with its detected processor names source lines.', { checked: page.columns.source }),
      ] },
      item('Hide search hits', act.hideHits, closed ?? (page.hits ? undefined : 'The band shows none.')),
      item('Reset layout', act.resetLayout),
    ] },
    { label: 'Go', entries: () => [
      item('Previous address', () => act.step(-1), closed ?? (page.steps.back ? undefined : 'This is the first place.'), { keys: keyText(KEYS.back) }),
      item('Next address', () => act.step(1), closed ?? (page.steps.forward ? undefined : 'This is the last place.'), { keys: keyText(KEYS.forward) }),
      line,
      item('Address or name', () => act.search(), undefined, { keys: keyText(KEYS.search) }),
      item('Entry point', act.entry, closed ?? (page.entry ? undefined : 'This file names no entry point.'), { code: 'hint', hint: page.entry ?? undefined }),
      item('Start of the file', act.start, closed),
      item('Next function', () => act.neighbour(1), closed),
      item('Previous function', () => act.neighbour(-1), closed),
      line,
      item('References', act.references, closed, { keys: keyText(KEYS.references) }),
      item('Show in hex', act.bytes, closed, { keys: keyText(KEYS.hex) }),
      line,
      item(page.marked ? 'Remove bookmark' : 'Bookmark address', act.bookmark, closed),
      { label: 'Bookmarks', blocked: closed ?? (page.marks.length ? undefined : 'No address has a bookmark yet.'), items: () =>
        page.marks.map(({ name, address }) => item(name, () => act.goTo(address), undefined, { code: 'all', hint: address64(address) ?? undefined })) },
      { label: 'Recent locations', blocked: closed ?? (page.recent.length ? undefined : 'No place was visited yet.'), items: () =>
        page.recent.slice(0, 20).map(({ index, name, where }) => item(name, () => act.revisit(index), undefined, { code: 'all', hint: where })) },
      line,
      item('Search workspace', act.workspace, closed, { keys: keyText(KEYS.workspace) }),
    ] },
    { label: 'Analysis', entries: () => [
      item('Run analysis', act.analyze, closed ?? working),
      page.analysis.running
        ? item('Cancel analysis', act.cancel, page.analysis.cancelling ? 'It stops after this step.' : undefined)
        : item('Continue analysis', act.resume, closed ?? (page.analysis.unfinished ? undefined : 'Every stage has finished.')),
      ...online ? [item('Analyze on the online server', act.analyzeOnline, kept ?? working)] : [],
      item('Restart engine', act.restart, closed ?? (page.analysis.stuck ? undefined : 'The engine is not busy.')),
      line,
      item('Analysis at this address', act.inspect, closed),
      item('Evaluate from here', act.evaluate, closed),
      item('Import C declarations', act.types, closed),
      item('Attach debug file', act.debug, closed ?? page.bare),
      item('Find debug file', act.findDebug, closed ?? page.bare),
      item('Read strings again', act.strings, closed),
      item('Compare analysis', act.compare, kept),
    ] },
    { label: 'Tools', entries: () => [
      item('Run a Rizin command', () => act.search('>'), closed),
      item('Engine log', act.log, closed),
      item('Inspect mapped bytes', act.memory, closed, { code: 'hint', hint: page.address }),
      item('Types', act.typeList, closed),
      item('Read as a format', act.readFormat, closed),
      item('Ask the assistant', act.ask, closed, { keys: keyText(KEYS.ask), code: 'hint', hint: page.address }),
      item('Link an AI client', act.link, closed),
      item('Calculate or assemble', () => act.search('='), closed),
      item('Write a script', () => act.view('scripts'), closed),
      line,
      item('Settings', () => act.settings(), undefined, { keys: keyText(KEYS.settings) }),
    ] },
    { label: 'Help', entries: () => [
      item('Keyboard shortcuts', act.shortcuts, undefined, { keys: keyText(KEYS.shortcuts) }),
      item('Find a Rizin command', () => act.search('?'), closed),
      item('Formats and processors', act.formats),
      line,
      item('Engine report', () => act.settings('runtime')),
      item('Report a problem', act.problem),
      item('Licenses', act.licenses),
    ] },
  ];
}

// the bar for as long as the page is there. what a menu holds is read when it opens.
export const lastingMenus = (page: () => Page): BarMenu[] =>
  menusOf(page()).map(({ label }, i) => ({ label, entries: () => menusOf(page())[i].entries() }));

// what can be done at one address, the one on screen or that of a row.
export interface AddressActions extends Pick<Page, 'address' | 'marked' | 'shown'> {
  act: Pick<Page['act'], 'goTo' | 'references' | 'comment' | 'rename' | 'type' | 'bytes' | 'copyAddress' | 'bookmark' | 'toggle' | 'evaluate' | 'ask'> & { decode?: Act };
}

// what the row of a listing knows and does itself.
export interface LineActions {
  // opens the row itself, for example the instruction of a decompiled line.
  first?: MenuItem;
  // where the row leads, its jump first.
  targets: { to: Address; name?: string }[];
  follow: (to: Address) => void;
  beside?: { label: string; open: (to: Address) => void };
  // opens the field in the row. without it a dialog asks.
  comment?: Act;
  highlight?: MenuItem[];
  // the names in its text.
  renames?: MenuItem[];
  // of all selected rows together.
  copy: MenuItem;
  select?: MenuItem;
}

export const renamesEntry = (renames: MenuItem[] = []): MenuItem[] => renames.length ? [{ label: 'Rename in this line', items: () => renames }] : [];

const nowhere = 'This line leads nowhere.';

// leads is null when the instruction on screen goes nowhere, undefined when that is not known.
export function addressEntries({ act, address, marked, shown }: AddressActions, leads?: Address | null, row?: LineActions): MenuEntry[] {
  const targets = row?.targets ?? (leads == null ? [] : [{ to: leads }]);
  const target = targets[0]?.to;
  const goTo = row?.follow ?? act.goTo;
  const beside = target ?? (row?.first && addressValue(address));
  return [
    ...row?.first ? [row.first] : [],
    ...target !== undefined ? [{ label: 'Go to ' + formatAddressShort(target), keys: row && 'Enter', run: () => goTo(target) }]
      : leads === undefined && !row || row?.first ? [] : [{ label: 'Go to target', blocked: nowhere }],
    ...row?.beside ? [beside == null ? { label: row.beside.label, blocked: nowhere } : { label: row.beside.label, keys: keyText([MOD_KEY, 'Enter']), run: () => row.beside!.open(beside) }] : [],
    ...targets.length > 1 ? [{ label: 'All targets', items: () => targets.map(({ to, name }) => ({ label: formatAddressShort(to), code: 'all' as const, hint: name, run: () => goTo(to) })) }] : [],
    { label: 'References', keys: row && keyText(KEYS.references), run: act.references },
    { label: 'Comment', keys: row && keyText(KEYS.comment), run: row?.comment ?? act.comment },
    line,
    { label: 'Rename', keys: row && keyText(KEYS.rename), run: act.rename },
    ...renamesEntry(row?.renames),
    { label: 'Set type', keys: row && keyText(KEYS.type), run: act.type },
    ...row?.highlight ? [{ label: 'Highlight', items: () => row.highlight! }] : [],
    { label: marked ? 'Remove bookmark' : 'Bookmark address', run: act.bookmark },
    line,
    { label: 'Show in hex', keys: row && keyText(KEYS.hex), run: act.bytes },
    ...act.decode ? [{ label: 'Decode overrides', run: act.decode }] : [],
    { label: 'Evaluate from here', run: act.evaluate },
    { label: 'Ask about this', keys: row && keyText(KEYS.ask), run: act.ask },
    line,
    { label: 'Copy address', run: act.copyAddress, code: 'hint', hint: address },
    ...row ? [row.copy] : [],
    ...row?.select ? [row.select] : [],
    line,
    { label: 'Inspector', run: () => act.toggle('inspector'), checked: shown.inspector },
  ];
}

export interface NamedCommand extends MenuItem {
  // the menu it is in.
  menu: string;
  // it leads to a row of the settings.
  setting?: boolean;
}

// every command of the menus once, for the search field.
export function commandsOf(menus: readonly BarMenu[]): NamedCommand[] {
  const found: NamedCommand[] = [];
  const add = (entries: MenuEntry[], menu: string) => {
    for (const entry of entries) {
      if (!entry) continue;
      if (!entry.items) found.push({ ...entry, menu });
      else if (entry.blocked === undefined) add(entry.items(), entry.label);
    }
  };
  for (const { label, entries } of menus) add(entries(), label);
  return found;
}

export const settingCommands = (open: Page['act']['settings']): NamedCommand[] =>
  allSettings.map(({ id, label, page }) => ({ label, menu: `Settings, ${settingsPages[page]}`, setting: true, run: () => open(page, id) }));
