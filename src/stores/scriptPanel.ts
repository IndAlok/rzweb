import { createStore } from 'zustand';
import { isExtension, type TitledResult } from '@/lib/extensions';
import { tabState } from '@/lib/utils/tabState';
import type { SavedScript } from './scriptStore';

export interface ScriptPanel {
  name: string;
  opened: SavedScript | null;
  text: string;
  edited: boolean;
  extension: boolean;
  editor: unknown;
  output: string;
  result: TitledResult | null;
  outcome: string;
  line: number | null;
  shown: 'list' | 'script' | 'output';
  api: boolean;
  request: number | null;
  stop: (() => void) | null;
}

const EXAMPLE = '# One rizin command per line. Lines starting with # are comments.\nafl\npdf @ main';

// per project tab. asked before closing.
export const scriptPanel = tabState(() => createStore<ScriptPanel>(() => ({
  name: '', opened: null, text: EXAMPLE, edited: false, extension: false, editor: null, output: '', result: null, outcome: '', line: null,
  shown: 'script', api: false, request: null, stop: null,
})));

export const describeText = (source: string, text: string) => ({ edited: source !== text, extension: isExtension(source), line: null });

export function unsavedScript(rizin: Parameters<typeof scriptPanel>[0]) {
  const { edited, name } = scriptPanel(rizin).getState();
  return edited ? name.trim() || 'Untitled' : null;
}
