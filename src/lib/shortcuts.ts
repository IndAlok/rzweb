import { useSettingsStore, type ActivePanel } from '@/stores';

export const isMac =
  typeof navigator !== 'undefined' &&
  /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent || '');

export const MOD_KEY = isMac ? 'Cmd' : 'Ctrl';
export const ALT_KEY = isMac ? 'Option' : 'Alt';

type Stroke = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey'>;

const PLACES: Record<string, string> = { Semicolon: ';', Comma: ',', Slash: '/' };

// lowercase key. other scripts map to the latin key at that position, so greek or russian layouts work.
export function latinKey({ key, code }: Pick<KeyboardEvent, 'key' | 'code'>) {
  if (key.length !== 1 || /^[ -~]$/.test(key)) return key.length === 1 ? key.toLowerCase() : key;
  return /^Key([A-Z])$/.exec(code)?.[1].toLowerCase() ?? PLACES[code] ?? key;
}

const PAGE_KEYS = { k: 'search', o: 'open', s: 'save', b: 'functions', i: 'inspector', ',': 'settings', '/': 'shortcuts' } as const;
export type PageCommand = (typeof PAGE_KEYS)[keyof typeof PAGE_KEYS] | 'workspace' | 'drawer';

export function pageCommand(event: Stroke, mac = isMac): PageCommand | null {
  const { ctrlKey, metaKey, altKey, shiftKey } = event;
  if (altKey) return null;
  // the key below escape, which varies by layout.
  if (ctrlKey && !metaKey && !shiftKey && (event.code === 'Backquote' || event.key === '`')) return 'drawer';
  if (mac ? !metaKey || ctrlKey : !ctrlKey || metaKey) return null;
  const key = latinKey(event);
  if (key === 'f') return shiftKey ? 'workspace' : null;
  // slash often needs shift.
  if ((shiftKey && key !== '/') || !Object.prototype.hasOwnProperty.call(PAGE_KEYS, key)) return null;
  return PAGE_KEYS[key as keyof typeof PAGE_KEYS];
}

export const findKey = (event: Stroke, mac = isMac) => (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)
  && !event.altKey && !event.shiftKey && latinKey(event) === 'f';

export const undoKey = (event: Stroke, mac = isMac) => (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)
  && !event.altKey && (latinKey(event) === 'z' || (!mac && latinKey(event) === 'y'));

// by physical key: french digits need shift, and mac option types symbols.
export function viewDigit({ code, ctrlKey, altKey, metaKey, shiftKey, target }: Omit<Stroke, 'key'> & Pick<KeyboardEvent, 'target'>): number | null {
  if (!altKey || ctrlKey || metaKey || shiftKey) return null;
  const [, row, digit] = /^(Digit|Numpad)([1-9])$/.exec(code) ?? [];
  // windows alt codes use the numpad.
  return digit && !(row === 'Numpad' && field(target)) ? Number(digit) : null;
}

const field = (target: EventTarget | null) => /^(?:INPUT|TEXTAREA)$/.test((target as Element | null)?.tagName ?? '');

// mac option+digit types symbols in some layouts.
export function typesSymbol({ key, target }: Pick<KeyboardEvent, 'key' | 'target'>, mac = isMac) {
  return mac && field(target) && /^[!-/:-~]$/.test(key);
}

// on mac, option+arrow moves by word in fields. elsewhere alt+arrow leaves the page.
export function historyKey({ target }: Pick<KeyboardEvent, 'target'>, mac = isMac): 'go' | 'stay' | null {
  const element = target as HTMLElement | null;
  if (field(element) || element?.isContentEditable) return mac ? null : 'stay';
  return element?.closest?.('[role=dialog], [role=alertdialog]') ? 'stay' : 'go';
}

// left to the browser in the terminal. on mac, ctrl+c only interrupts.
export function copiesOrPastes(event: Pick<KeyboardEvent, 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey' | 'keyCode'>, selected: boolean, mac = isMac) {
  if (mac || !event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return false;
  // keyCode is layout independent.
  return event.keyCode === 86 || (event.keyCode === 67 && selected);
}

// confirms or cancels composition only. safari sends it afterwards with keyCode 229.
export const composes = ({ isComposing, keyCode }: Pick<KeyboardEvent, 'isComposing' | 'keyCode'>) => isComposing || keyCode === 229;

// on screen keyboards lack a second newline key, so enter adds a line.
const byTouch = () => matchMedia('(pointer: coarse)').matches;
export const savesLines = ({ key, shiftKey, ctrlKey, metaKey }: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'metaKey'>) => key === 'Enter' && (ctrlKey || metaKey || (!shiftKey && !byTouch()));
export const linesKeys = (accept: string, keeps: boolean) => byTouch() ? keeps ? 'Closing keeps the text as a draft.' : ''
  : `Enter: ${accept.toLowerCase()}. Shift+Enter: new line.` + (keeps ? ' Esc: keep as a draft.' : '');

export const opensBeside = ({ ctrlKey, metaKey }: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey'>) => ctrlKey || metaKey;

export interface KeyShortcut {
  keys: readonly string[];
  description: string;
}

export const KEYS = {
  search: [MOD_KEY, 'K'],
  open: [MOD_KEY, 'O'],
  save: [MOD_KEY, 'S'],
  functions: [MOD_KEY, 'B'],
  inspector: [MOD_KEY, 'I'],
  drawer: ['Ctrl', '`'],
  find: [MOD_KEY, 'F'],
  workspace: [MOD_KEY, 'Shift', 'F'],
  back: [ALT_KEY, 'Left'],
  forward: [ALT_KEY, 'Right'],
  pane: ['F6'],
  settings: [MOD_KEY, ','],
  shortcuts: [MOD_KEY, '/'],
  goTo: ['G'],
  references: ['X'],
  rename: ['N'],
  comment: [';'],
  type: ['Y'],
  graph: ['Space'],
  hex: ['H'],
  decompiler: ['D'],
  ask: ['A'],
} as const;

const LETTERS: readonly (readonly string[])[] = [KEYS.goTo, KEYS.references, KEYS.rename, KEYS.comment, KEYS.type, KEYS.graph, KEYS.hex, KEYS.decompiler, KEYS.ask];
const lettersOff = () => !useSettingsStore.getState().letterKeys;

export const keyText = (keys: readonly string[]) => LETTERS.includes(keys) && lettersOff() ? '' : keys.join('+');

export const GLOBAL_SHORTCUTS: readonly KeyShortcut[] = [
  { keys: KEYS.search, description: 'Go to an address or name, or run a command' },
  { keys: KEYS.find, description: 'Find in this view' },
  { keys: KEYS.workspace, description: 'Search the workspace' },
  { keys: KEYS.back, description: 'Back to the last place' },
  { keys: KEYS.forward, description: 'Forward again' },
  { keys: KEYS.open, description: 'Open a binary' },
  { keys: KEYS.save, description: 'Save the project as a file' },
  { keys: KEYS.functions, description: 'Function list' },
  { keys: KEYS.inspector, description: 'Inspector' },
  { keys: KEYS.drawer, description: 'Terminal drawer' },
  { keys: KEYS.pane, description: 'Next pane' },
  { keys: ['Arrows'], description: 'Move in the function list' },
  { keys: KEYS.settings, description: 'Settings' },
  { keys: KEYS.shortcuts, description: 'Keyboard shortcuts' },
  { keys: ['Esc'], description: 'Close a dialog, or the newest message' },
];

const CODE_KEYS = {
  g: 'goTo', x: 'references', n: 'rename', ';': 'comment', y: 'type', ' ': 'graph', h: 'hex', d: 'decompiler', a: 'ask', Escape: 'back',
} as const;
export type CodeCommand = (typeof CODE_KEYS)[keyof typeof CODE_KEYS];
const codeViews: readonly ActivePanel[] = ['disasm', 'graph', 'callgraph', 'decompiler'];

// the hex view only takes go to address.
export function codeCommand(event: Stroke & Pick<KeyboardEvent, 'target' | 'isComposing'>, view: ActivePanel): CodeCommand | null {
  if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing || (event.key.length === 1 && lettersOff())) return null;
  const element = event.target as HTMLElement | null;
  if (field(element) || element?.isContentEditable || element?.closest?.('select, [role=dialog], [role=alertdialog], [role=menu], .xterm')) return null;
  // space presses the focused button.
  if (event.key === ' ' && (event.shiftKey || element?.closest?.('button, a, summary'))) return null;
  const key = latinKey(event);
  // ; needs shift on many layouts.
  if (event.shiftKey && /^[a-z]$/.test(key)) return null;
  const command = Object.prototype.hasOwnProperty.call(CODE_KEYS, key) ? CODE_KEYS[key as keyof typeof CODE_KEYS] : null;
  return codeViews.includes(view) || (view === 'hex' && command === 'goTo') ? command : null;
}

export const TABLE_SHORTCUTS: readonly KeyShortcut[] = [
  { keys: ['Arrows'], description: 'Select a row' },
  { keys: ['Enter'], description: 'Open its address' },
  { keys: [MOD_KEY, 'Enter'], description: 'Open it in the second pane' },
  { keys: ['Space'], description: 'Details of the row' },
  { keys: [MOD_KEY, 'C'], description: 'Copy its value' },
  { keys: ['Shift', 'F10'], description: 'Everything else for the row' },
  { keys: [MOD_KEY, 'F'], description: 'Filter. Any letter starts one too' },
  { keys: ['Shift', 'Left'], description: 'On a column, make it narrower. Right makes it wider' },
];

export const CODE_SHORTCUTS: readonly KeyShortcut[] = [
  { keys: ['Esc'], description: 'Back to the last place' },
  { keys: KEYS.goTo, description: 'Go to an address or name' },
  { keys: KEYS.references, description: 'References' },
  { keys: KEYS.rename, description: 'Rename' },
  { keys: KEYS.comment, description: 'Comment' },
  { keys: KEYS.type, description: 'Set the type' },
  { keys: KEYS.graph, description: 'Listing or graph' },
  { keys: KEYS.hex, description: 'Show in hex' },
  { keys: KEYS.decompiler, description: 'Decompiler' },
  { keys: KEYS.ask, description: 'Ask the assistant about this address' },
];

export const PANEL_SHORTCUTS: readonly { view: ActivePanel; items: readonly KeyShortcut[] }[] = [
  {
    view: 'terminal',
    items: [
      { keys: [MOD_KEY, 'F'], description: 'Find in the output' },
      { keys: [MOD_KEY, 'C'], description: 'Copy the selection' },
      { keys: ['Ctrl', 'C'], description: 'Without a selection, cancel the line, close the pager or stop a command' },
      { keys: [MOD_KEY, 'V'], description: 'Paste. Several lines are shown first' },
      { keys: ['Shift', 'Tab'], description: 'Leave the terminal' },
    ],
  },
  {
    view: 'disasm',
    items: [
      { keys: ['Arrows'], description: 'Select an instruction' },
      { keys: ['Enter'], description: 'Follow its jump or call' },
      { keys: [MOD_KEY, 'Enter'], description: 'Open what it refers to in the second pane' },
      { keys: [MOD_KEY, 'F'], description: 'Find a line. Enter and Shift+Enter go through the matches' },
      { keys: ['Shift', 'Arrows'], description: 'Select several instructions' },
      { keys: [MOD_KEY, 'A'], description: 'Select all instructions' },
      { keys: [MOD_KEY, 'C'], description: 'Copy the selected instructions' },
      { keys: ['Shift', 'F10'], description: 'Menu of the instruction' },
    ],
  },
  {
    view: 'decompiler',
    items: [
      { keys: ['Arrows'], description: 'Select a line, with Shift several' },
      { keys: ['Enter'], description: 'Go where the line leads, or to its instruction' },
      { keys: [MOD_KEY, 'F'], description: 'Find a line. Enter and Shift+Enter go through the matches' },
      { keys: [MOD_KEY, 'C'], description: 'Copy the selected lines' },
    ],
  },
  {
    view: 'graph',
    items: [
      { keys: ['Arrows'], description: 'Go through a block, along its edges and to the blocks beside it' },
      { keys: ['Page Down'], description: 'Block that follows' },
      { keys: ['Page Up'], description: 'Block before' },
      { keys: ['Home'], description: 'Entry of the function' },
      { keys: ['Enter'], description: 'Follow a jump or call, or open a function' },
      { keys: ['+'], description: 'Zoom in' },
      { keys: ['-'], description: 'Zoom out' },
      { keys: ['0'], description: 'Fit the graph' },
    ],
  },
  {
    view: 'scripts',
    items: [
      { keys: [MOD_KEY, 'Enter'], description: 'Run the script' },
      { keys: [MOD_KEY, 'F'], description: 'Find in the script' },
      { keys: [MOD_KEY, 'S'], description: 'Save the script' },
      { keys: ['Esc', 'Tab'], description: 'Leave the editor, one key after the other' },
    ],
  },
  {
    view: 'hex',
    items: [
      { keys: ['Arrows'], description: 'Move one byte or row' },
      { keys: ['Shift', 'Arrows'], description: 'Select bytes' },
      { keys: ['Home'], description: 'Start of the row, or of the file with Ctrl' },
      { keys: ['End'], description: 'End of the row, or of the file with Ctrl' },
      { keys: ['Space'], description: 'One page on without the cursor, with Shift back' },
      { keys: KEYS.goTo, description: 'Go to an address or name' },
      { keys: [MOD_KEY, 'G'], description: 'Go to an offset in the file' },
      { keys: [MOD_KEY, 'A'], description: 'Select all bytes' },
      { keys: [MOD_KEY, 'C'], description: 'Copy the selected bytes' },
      { keys: ['Esc'], description: 'Drop the selection, or what was typed' },
      { keys: ['Enter'], description: 'Edit the byte while editing is on' },
      { keys: ['Shift', 'Enter'], description: 'Edit the text from here on' },
      { keys: ['0 to F'], description: 'Type over the bytes from here on' },
      { keys: [MOD_KEY, 'V'], description: 'Write the copied bytes here' },
      { keys: ['Insert'], description: 'Insert bytes' },
      { keys: ['Delete'], description: 'Remove the selected bytes' },
      { keys: [MOD_KEY, 'Z'], description: 'Undo the last edit, with Shift redo' },
    ],
  },
  {
    view: 'info',
    items: [
      { keys: ['Tab'], description: 'Next part of the page' },
      { keys: ['Arrows'], description: 'Next address, copy button or section' },
      { keys: ['Enter'], description: 'Open the address, or copy the value' },
    ],
  },
  {
    view: 'explorer',
    items: [
      { keys: ['Arrows'], description: 'In the list at the left, choose a type of record' },
      { keys: ['Letters'], description: 'Go to the type that starts with them' },
    ],
  },
];
