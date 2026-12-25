import { createStore } from 'zustand';
import { isExtension, type TitledResult } from '@/lib/extensions';
import { tabState } from '@/lib/utils/tabState';
import type { SavedScript } from './scriptStore';

export interface ScriptPanel {
  name: string;
  opened: SavedScript | null;
  // the text as it was opened or last saved.
  text: string;
  // the editor holds something else than that.
  edited: boolean;
  // its first comment says that it is an extension.
  extension: boolean;
  editor: unknown;
  output: string;
  // the table or the file of an extension.
  result: TitledResult | null;
  // what the last run did to the project.
  outcome: string;
  // the line of the editor that failed.
  line: number | null;
  // the part on screen where there is room for one only.
  shown: 'list' | 'script' | 'output';
  // the list of calls is open.
  api: boolean;
  // the script that has not returned yet.
  request: number | null;
  // ends the extension that runs.
  stop: (() => void) | null;
}

const EXAMPLE = '# One rizin command per line. Lines starting with # are comments.\nafl\npdf @ main';

// the scripts view of each project tab. the page asks it before a tab closes.
export const scriptPanel = tabState(() => createStore<ScriptPanel>(() => ({
  name: '', opened: null, text: EXAMPLE, edited: false, extension: false, editor: null, output: '', result: null, outcome: '', line: null,
  shown: 'script', api: false, request: null, stop: null,
})));

// what the panel remembers about the text in its editor.
export const describeText = (source: string, text: string) => ({ edited: source !== text, extension: isExtension(source), line: null });

export function unsavedScript(rizin: Parameters<typeof scriptPanel>[0]) {
  const { edited, name } = scriptPanel(rizin).getState();
  return edited ? name.trim() || 'Untitled' : null;
}
