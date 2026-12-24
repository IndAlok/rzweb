import { create } from 'zustand';
import { noTrail, type Trail } from '@/lib/rizin/navigation';
import type { LoadedFile } from './fileStore';
import type { ActivePanel } from './uiStore';

export type Companion = 'none' | 'terminal' | 'hex' | 'graph' | 'disasm' | 'decompiler' | 'comparison';

export interface AnalysisTab {
  companion?: Companion;
  paneWidth?: number;
  pinnedOffset?: number;
  // where the code in the second pane is, once it no longer follows the main view.
  pane?: Trail;
  // typed for this tab, until its terminal takes it.
  command?: string;
  // typed like it, but not run.
  draft?: string;
  // text for the script editor, until that takes it.
  script?: string;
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

export const useTabStore = create<TabState>((set, get) => ({
  tabs: [],
  activeTabId: null,

  openTab: (file) => {
    const id = file.id;
    const exists = get().tabs.some((t) => t.id === id);
    if (!exists) {
      set((state) => ({ tabs: [...state.tabs, { id, file, trail: noTrail }] }));
    }
    set({ activeTabId: id });
    return id;
  },

  replaceProject: (id, file) => set(state => ({
    tabs: state.tabs.map(tab => tab.id === id ? { ...tab, id: file.id, file } : tab),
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
  setCompanion: (id, companion, pinnedOffset) =>
    set(state => ({ tabs: state.tabs.map(tab => tab.id === id
      ? { ...tab, companion, pinnedOffset, pane: companion === 'disasm' || companion === 'decompiler' ? tab.pane : undefined } : tab) })),

  reset: () => set({ tabs: [], activeTabId: null }),
}));
