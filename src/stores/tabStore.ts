import { create } from 'zustand';
import { noDrafts, type Drafts } from '@/lib/commentDrafts';
import { addressValue } from '@/lib/rizin/analysisModel';
import { noTrail, visit, type Place, type Trail } from '@/lib/rizin/navigation';
import { VIEWS } from '@/lib/views';
import type { LoadedFile } from './fileStore';
import { projectSession } from './sessionStore';
import type { ActivePanel } from './uiStore';

export type Companion = 'none' | 'terminal' | 'hex' | 'graph' | 'disasm' | 'decompiler' | 'assistant' | 'comparison';

const kept: (Companion | undefined)[] = ['none', 'terminal', 'hex', 'graph', 'disasm', 'decompiler'];

const shown = ({ places, index }: Trail): Place | undefined => places[index];

function keepScreen({ id, file, companion, trail, pane, pinnedOffset }: AnalysisTab) {
  if (file.temporary) return;
  const main = shown(trail);
  try {
    projectSession(id).setState(last => ({
      ...(companion && kept.includes(companion) && { pane: companion }),
      screen: { main: main && main.view !== 'assistant' ? main : last.screen?.main, second: pane && shown(pane), pinnedOffset },
    }));
  } catch { /* without storage the places are kept for this time only */ }
}

const isAddress = (value: unknown) => (typeof value === 'number' || typeof value === 'string') && addressValue(value) !== null;
const isOffset = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

function savedPlace(saved: Partial<Place> | undefined): Trail | undefined {
  const { view, address, listing, offset, filter } = saved ?? {};
  if (view === 'assistant' || !VIEWS.some(({ id }) => id === view) || !isAddress(address) || !isAddress(listing?.address) || !isOffset(offset) || typeof filter !== 'string') return undefined;
  return visit(noTrail, saved as Place);
}

function keptScreen({ id, temporary }: LoadedFile): Pick<AnalysisTab, 'trail' | 'companion' | 'pane' | 'pinnedOffset'> {
  if (temporary) return { trail: noTrail };
  const { pane, screen } = projectSession(id).getState();
  const companion = kept.includes(pane) ? pane : undefined;
  return {
    companion, trail: savedPlace(screen?.main) ?? noTrail,
    pane: companion === 'disasm' || companion === 'decompiler' ? savedPlace(screen?.second) : undefined,
    pinnedOffset: companion === 'hex' && isOffset(screen?.pinnedOffset) ? screen.pinnedOffset : undefined,
  };
}

export interface AnalysisTab {
  companion?: Companion;
  paneWidth?: number;
  pinnedOffset?: number;
  // set once the second pane stops following.
  pane?: Trail;
  command?: string;
  starting?: import('../../mcp/src/startOptions').StartRun;
  draft?: string;
  question?: string;
  script?: string;
  comments: Drafts;
  explore?: { table: 'tj' } | { debug: File };
  phase?: string;
  trouble?: string;
  unsaved?: boolean;
  wanted?: ActivePanel;
  stopped?: boolean;
  id: string;
  file: LoadedFile;
  // numbers same named files.
  copy?: number;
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
  sizeCompanion: (id: string, width?: number) => void;
  setCompanion: (id: string, companion: Companion, pinnedOffset?: number) => void;
  reset: () => void;
}

export const tabName = ({ file, copy }: Pick<AnalysisTab, 'file' | 'copy'>) => copy ? `${file.name} (${copy})` : file.name;

// lowest free number for the name. the first has none.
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
      set((state) => ({ tabs: [...state.tabs, { id, file, copy: copyNumber(file.name, state.tabs), comments: noDrafts(), ...keptScreen(file) }] }));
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

  updateTab: (id, change) => {
    set(state => ({ tabs: state.tabs.map(tab => tab.id === id ? { ...tab, ...change } : tab) }));
    const tab = ('trail' in change || 'pane' in change) && get().tabs.find(entry => entry.id === id);
    if (tab) keepScreen(tab);
  },

  sizeCompanion: (id, paneWidth) =>
    set(state => ({ tabs: state.tabs.map(tab => tab.id === id ? { ...tab, paneWidth } : tab) })),

  setCompanion: (id, companion, pinnedOffset) => {
    set(state => ({ tabs: state.tabs.map(tab => tab.id === id
      ? { ...tab, companion, pinnedOffset, pane: companion === 'disasm' || companion === 'decompiler' ? tab.pane : undefined } : tab) }));
    const tab = get().tabs.find(entry => entry.id === id);
    if (tab) keepScreen(tab);
  },

  reset: () => set({ tabs: [], activeTabId: null }),
}));
