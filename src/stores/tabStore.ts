import { create } from 'zustand';
import { noDrafts, type Drafts } from '@/lib/commentDrafts';
import { noTrail, type Trail } from '@/lib/rizin/navigation';
import type { LoadedFile } from './fileStore';
import { projectSession } from './sessionStore';
import type { ActivePanel } from './uiStore';

export type Companion = 'none' | 'terminal' | 'hex' | 'graph' | 'disasm' | 'decompiler' | 'assistant' | 'comparison';

// a comparison and a talk begin anew when a project is opened again.
const kept: (Companion | undefined)[] = ['none', 'terminal', 'hex', 'graph', 'disasm', 'decompiler'];

function keepPane(id: string, pane: Companion) {
  if (!kept.includes(pane)) return;
  try {
    projectSession(id).setState({ pane });
  } catch { /* without storage the pane changes for this time only */ }
}

function keptPane({ id, temporary }: LoadedFile) {
  if (temporary) return undefined;
  const { pane } = projectSession(id).getState();
  return kept.includes(pane) ? pane : undefined;
}

export interface AnalysisTab {
  companion?: Companion;
  paneWidth?: number;
  pinnedOffset?: number;
  // where the code in the second pane is, once it no longer follows the main view.
  pane?: Trail;
  // typed for this tab, until its terminal takes it.
  command?: string;
  // what the file was opened with, until the terminal has it.
  starting?: import('../../mcp/src/startOptions').StartRun;
  // typed like it, but not run.
  draft?: string;
  // the beginning of a question for the assistant, until its field takes it.
  question?: string;
  // text for the script editor, until that takes it.
  script?: string;
  comments: Drafts;
  // what the explorer shows next, until it takes it.
  explore?: { table: 'tj' } | { debug: File };
  // the stage of its analysis while that runs.
  phase?: string;
  // what went wrong while another tab was open.
  trouble?: string;
  // it has changes that are not stored yet.
  unsaved?: boolean;
  // the view that was chosen while the file was still opening.
  wanted?: ActivePanel;
  // its engine was ended during analysis, so the next run is up to the user.
  stopped?: boolean;
  id: string;
  file: LoadedFile;
  // tells it from the open files with the same name.
  copy?: number;
  // where it was, and at its index what it shows.
  trail: Trail;
}

interface TabState {
  tabs: AnalysisTab[];
  activeTabId: string | null;

  openTab: (file: LoadedFile) => string;
  closeTab: (id: string) => void;
  replaceProject: (id: string, file: LoadedFile) => void;
  setActiveTab: (id: string) => void;
  updateTab: (id: string, change: Partial<Omit<AnalysisTab, 'id' | 'file'>>) => void;
  // no width is the default one.
  sizeCompanion: (id: string, width?: number) => void;
  setCompanion: (id: string, companion: Companion, pinnedOffset?: number) => void;
  reset: () => void;
}

export const tabName = ({ file, copy }: Pick<AnalysisTab, 'file' | 'copy'>) => copy ? `${file.name} (${copy})` : file.name;

// the lowest number that no other open file with this name has. the first has none.
function copyNumber(name: string, others: readonly AnalysisTab[]) {
  const taken = new Set(others.filter(tab => tab.file.name === name).map(({ copy }) => copy ?? 1));
  let copy = 1;
  while (taken.has(copy)) copy++;
  return copy === 1 ? undefined : copy;
}

export const useTabStore = create<TabState>((set, get) => ({
  tabs: [],
  activeTabId: null,

  openTab: (file) => {
    const id = file.id;
    const exists = get().tabs.some((t) => t.id === id);
    if (!exists) {
      set((state) => ({ tabs: [...state.tabs, { id, file, copy: copyNumber(file.name, state.tabs), trail: noTrail, comments: noDrafts(), companion: keptPane(file) }] }));
    }
    set({ activeTabId: id });
    return id;
  },

  replaceProject: (id, file) => set(state => ({
    tabs: state.tabs.map(tab => tab.id === id ? { ...tab, id: file.id, file, copy: copyNumber(file.name, state.tabs.filter(other => other !== tab)) } : tab),
    activeTabId: state.activeTabId === id ? file.id : state.activeTabId,
  })),

  closeTab: (id) => {
    set((state) => {
      const index = state.tabs.findIndex((t) => t.id === id);
      const tabs = state.tabs.filter((t) => t.id !== id);
      let activeTabId = state.activeTabId;
      if (state.activeTabId === id) {
        const next = tabs[index] ?? tabs[index - 1] ?? tabs[0] ?? null;
        activeTabId = next?.id ?? null;
      }
      return { tabs, activeTabId };
    });
  },

  setActiveTab: (id) => set({ activeTabId: id }),

  updateTab: (id, change) =>
    set(state => ({ tabs: state.tabs.map(tab => tab.id === id ? { ...tab, ...change } : tab) })),

  sizeCompanion: (id, paneWidth) =>
    set(state => ({ tabs: state.tabs.map(tab => tab.id === id ? { ...tab, paneWidth } : tab) })),

  // the other way to read code keeps its place.
  setCompanion: (id, companion, pinnedOffset) => {
    if (get().tabs.some(tab => tab.id === id && !tab.file.temporary)) keepPane(id, companion);
    set(state => ({ tabs: state.tabs.map(tab => tab.id === id
      ? { ...tab, companion, pinnedOffset, pane: companion === 'disasm' || companion === 'decompiler' ? tab.pane : undefined } : tab) }));
  },

  reset: () => set({ tabs: [], activeTabId: null }),
}));
