import type { ActivePanel } from '@/stores';

// Show the right modifier name for the host platform.
const isMac =
  typeof navigator !== 'undefined' &&
  /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent || '');

export const MOD_KEY = isMac ? 'Cmd' : 'Ctrl';
export const ALT_KEY = 'Alt';

const field = (target: EventTarget | null) => /^(?:INPUT|TEXTAREA)$/.test((target as Element | null)?.tagName ?? '');

// on a mac, option and a digit type [ ] { } | @ or # in some layouts.
export function typesSymbol({ key, target }: Pick<KeyboardEvent, 'key' | 'target'>, mac = isMac) {
  return mac && field(target) && /^[!-/:-~]$/.test(key);
}

// what alt with an arrow does. on a mac it moves the cursor of a text field by a word, elsewhere the browser would leave the page.
export function historyKey({ target }: Pick<KeyboardEvent, 'target'>, mac = isMac): 'go' | 'stay' | null {
  const element = target as HTMLElement | null;
  if (field(element) || element?.isContentEditable) return mac ? null : 'stay';
  return element?.closest?.('[role=dialog], [role=alertdialog]') ? 'stay' : 'go';
}

// ctrl+c with a selection and ctrl+v, which the browser answers in the terminal. a mac has cmd for both, there ctrl+c only stops.
export function copiesOrPastes(event: Pick<KeyboardEvent, 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey' | 'keyCode'>, selected: boolean, mac = isMac) {
  if (mac || !event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return false;
  // the same in every keyboard layout.
  return event.keyCode === 86 || (event.keyCode === 67 && selected);
}

// the key that confirms or drops composed text means nothing else. safari sends it after the composition, with this code.
export const composes = ({ isComposing, keyCode }: Pick<KeyboardEvent, 'isComposing' | 'keyCode'>) => isComposing || keyCode === 229;

// held while an address is opened, it goes to the other side of the split.
export const opensBeside = ({ ctrlKey, metaKey }: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey'>) => ctrlKey || metaKey;

export interface KeyShortcut {
  keys: string[];
  description: string;
}

export const GLOBAL_SHORTCUTS: readonly KeyShortcut[] = [
  { keys: [MOD_KEY, 'K'], description: 'Command palette' },
  { keys: [MOD_KEY, 'B'], description: 'Toggle sidebar' },
  { keys: [ALT_KEY, 'Left'], description: 'Back to the last place' },
  { keys: [ALT_KEY, 'Right'], description: 'Forward again' },
  { keys: ['Arrows'], description: 'Move in the function list' },
  { keys: [MOD_KEY, ','], description: 'Settings' },
  { keys: [MOD_KEY, '/'], description: 'Keyboard shortcuts' },
  { keys: ['Esc'], description: 'Close dialogs' },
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
    ],
  },
  {
    view: 'scripts',
    items: [
      { keys: [MOD_KEY, 'Enter'], description: 'Run the script' },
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
      { keys: ['Enter'], description: 'Edit the byte while editing is on' },
    ],
  },
];
