import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { toast } from '@/lib/toast';
import { codeSizes, densities, type Appearance, type Density } from '@/lib/appearance';
import { columnChoices, type ColumnChoice } from '@/lib/hex/shape';
import { isThemeId } from '@/lib/themes';
import type { FirstView } from '@/lib/views';
import { stages } from '../../mcp/src/stages';
import type { SymbolServers } from '../../mcp/src/symbolServers';
import { flag, isText, keepsSettings, oneOf, recordOf, siteStorage, soundMerge, text, valuesOf, within } from './siteStorage';

export type Theme = Appearance['theme'];

const sortKeys = ['name', 'format', 'functions', 'size', 'opened'] as const;
export type SortKey = (typeof sortKeys)[number];
export interface LibrarySort { by: SortKey; descending: boolean }

// the sheet is the inspector of a small screen.
export interface Docks { functions: number; inspector: number; drawer: number; sheet?: number }

interface SettingsState extends Appearance {
  firstView: FirstView;
  letterKeys: boolean;
  terminalFontSize: number;
  terminalScrollback: number;
  terminalAutocompleteMinChars: number;
  terminalAutocompleteMaxResults: number;
  terminalHistory: 'project' | 'shared';
  terminalScreenReader: boolean;
  analysisDepth: number;
  // files open for writing, as with `rizin -w`.
  openWritable: boolean;
  // the id of a saved script, as ~/.rizinrc of rizin.
  startScript: string;
  ioCache: boolean;
  maxOutputSizeMb: number;
  showLineNumbers: boolean;
  showBytes: boolean;
  showSourceLines: boolean;
  // zero chooses by the width of the pane.
  hexColumns: ColumnChoice;
  // until it was switched, a small screen shows the text only where it has room.
  hexText: boolean | null;
  cacheVersions: boolean;
  noAnalysis: boolean;
  // where someone looks for debug files instead of the usual servers.
  symbolServers: Partial<SymbolServers>;
  sidebarOpen: boolean;
  // unset until someone opens or closes it. then it depends on the room.
  inspectorOpen?: boolean;
  drawerOpen: boolean;
  // the bookmarks and notes below the function list.
  marksOpen: boolean;
  // the width of the lists beside the view and the height of the terminal below it, in pixels.
  docks: Docks;
  // the columns that someone made wider or narrower, by table and title, in characters.
  columnWidths: Record<string, Record<string, number>>;
  librarySort: LibrarySort;

  setTheme: (theme: Theme) => void;
  setDensity: (density: Density) => void;
  setCodeSize: (size: number) => void;
  setCodeFont: (name: string) => void;
  setFirstView: (view: FirstView) => void;
  setLetterKeys: (enabled: boolean) => void;
  setTerminalFontSize: (size: number) => void;
  setTerminalScrollback: (lines: number) => void;
  setTerminalAutocompleteMinChars: (chars: number) => void;
  setTerminalAutocompleteMaxResults: (count: number) => void;
  setTerminalHistory: (scope: 'project' | 'shared') => void;
  setTerminalScreenReader: (enabled: boolean) => void;
  setAnalysisDepth: (depth: number) => void;
  setIoCache: (enabled: boolean) => void;
  setMaxOutputSizeMb: (size: number) => void;
  setShowLineNumbers: (show: boolean) => void;
  setShowBytes: (show: boolean) => void;
  setShowSourceLines: (show: boolean) => void;
  setHexColumns: (columns: ColumnChoice) => void;
  setHexText: (show: boolean) => void;
  setCacheVersions: (cache: boolean) => void;
  setNoAnalysis: (enabled: boolean) => void;
  setOpenWritable: (enabled: boolean) => void;
  setStartScript: (id: string) => void;
  // without an address it is the usual one again.
  setSymbolServer: (kind: keyof SymbolServers, address?: string) => void;
  toggleSidebar: () => void;
  setInspectorOpen: (open: boolean) => void;
  setDrawerOpen: (open: boolean) => void;
  toggleMarks: () => void;
  setDock: (dock: keyof Docks, size?: number) => void;
  // without a width, all columns of the table are fitted again.
  setColumnWidth: (table: string, column?: string, width?: number) => void;
  setLibrarySort: (sort: LibrarySort) => void;
  resetDocks: () => void;
  // all but the layout.
  resetSettings: () => void;
}

export const defaultSettings = {
  theme: 'system' as Theme,
  density: 'normal' as Density,
  codeSize: 13,
  codeFont: '',
  firstView: 'file' as FirstView,
  letterKeys: true,
  terminalFontSize: 14,
  terminalScrollback: 10000,
  terminalAutocompleteMinChars: 2,
  terminalAutocompleteMaxResults: 12,
  terminalHistory: 'project' as const,
  terminalScreenReader: false,
  analysisDepth: 2,
  openWritable: false,
  startScript: '',
  ioCache: true,
  maxOutputSizeMb: 16,
  showLineNumbers: true,
  showBytes: true,
  showSourceLines: false,
  hexColumns: 0 as ColumnChoice,
  hexText: null as boolean | null,
  cacheVersions: true,
  noAnalysis: false,
  symbolServers: {} as Partial<SymbolServers>,
};

export const defaultDocks: Docks = { functions: 272, inspector: 312, drawer: 200 };
const defaultLayout = {
  sidebarOpen: true, inspectorOpen: undefined, drawerOpen: false, marksOpen: false, docks: defaultDocks, columnWidths: {},
  librarySort: { by: 'opened', descending: true } as LibrarySort,
};

const storage = siteStorage<SettingsState>(() => {
  // the settings say it themselves where the browser keeps none.
  if (keepsSettings()) toast.error('Settings not saved', {
    id: 'settings-not-saved',
    project: null,
    description: 'Browser storage is full. The change applies until you close this page.',
  });
});

const pixels = within(0, 10_000);
const merge = soundMerge<SettingsState>({
  theme: value => isText(value) && (value === 'system' || isThemeId(value)) ? value : undefined,
  density: oneOf(densities), codeSize: oneOf(codeSizes), codeFont: text, firstView: value => text(value) as FirstView | undefined, letterKeys: flag, openWritable: flag,
  terminalFontSize: within(6, 72), terminalScrollback: within(1, 1_000_000), terminalAutocompleteMinChars: within(1, 10), terminalAutocompleteMaxResults: within(1, 100),
  terminalHistory: oneOf(['project', 'shared']), terminalScreenReader: flag, analysisDepth: within(1, stages.length), ioCache: flag, maxOutputSizeMb: within(1, 1024),
  showLineNumbers: flag, showBytes: flag, showSourceLines: flag, hexColumns: oneOf<ColumnChoice>([0, ...columnChoices]), hexText: oneOf([true, false, null]),
  cacheVersions: flag, noAnalysis: flag, startScript: text, symbolServers: valuesOf(text), sidebarOpen: flag, inspectorOpen: flag, drawerOpen: flag, marksOpen: flag,
  docks: value => ({ ...defaultDocks, ...valuesOf(pixels)(value) }), columnWidths: valuesOf(valuesOf(within(1, 10_000))),
  librarySort: value => {
    const { by, descending } = recordOf(value);
    const key = oneOf(sortKeys)(by);
    return key && { by: key, descending: descending === true };
  },
});

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      ...defaultSettings,
      ...defaultLayout,

      setTheme: (theme) => set({ theme }),
      setDensity: (density) => set({ density }),
      setCodeSize: (codeSize) => set({ codeSize }),
      setCodeFont: (codeFont) => set({ codeFont }),
      setFirstView: (firstView) => set({ firstView }),
      setLetterKeys: (letterKeys) => set({ letterKeys }),
      setTerminalFontSize: (terminalFontSize) => set({ terminalFontSize }),
      setTerminalScrollback: (terminalScrollback) => set({ terminalScrollback }),
      setTerminalAutocompleteMinChars: (terminalAutocompleteMinChars) => set({
        terminalAutocompleteMinChars: clampInt(terminalAutocompleteMinChars, 1, 10),
      }),
      setTerminalAutocompleteMaxResults: (terminalAutocompleteMaxResults) => set({
        terminalAutocompleteMaxResults: clampInt(terminalAutocompleteMaxResults, 1, 100),
      }),
      setTerminalHistory: (terminalHistory) => set({ terminalHistory }),
      setTerminalScreenReader: (terminalScreenReader) => set({ terminalScreenReader }),
      setAnalysisDepth: (analysisDepth) => set({ analysisDepth }),
      setIoCache: (ioCache) => set({ ioCache }),
      setMaxOutputSizeMb: (maxOutputSizeMb) => set({ maxOutputSizeMb }),
      setShowLineNumbers: (showLineNumbers) => set({ showLineNumbers }),
      setShowBytes: (showBytes) => set({ showBytes }),
      setShowSourceLines: (showSourceLines) => set({ showSourceLines }),
      setHexColumns: (hexColumns) => set({ hexColumns }),
      setHexText: (hexText) => set({ hexText }),
      setCacheVersions: (cacheVersions) => set({ cacheVersions }),
      setNoAnalysis: (noAnalysis) => set({ noAnalysis }),
      setOpenWritable: (openWritable) => set({ openWritable }),
      setStartScript: (startScript) => set({ startScript }),
      setSymbolServer: (kind, address) => set(({ symbolServers }) => ({ symbolServers: { ...symbolServers, [kind]: address } })),
      toggleSidebar: () => set(({ sidebarOpen }) => ({ sidebarOpen: !sidebarOpen })),
      setInspectorOpen: (inspectorOpen) => set({ inspectorOpen }),
      setDrawerOpen: (drawerOpen) => set({ drawerOpen }),
      toggleMarks: () => set(({ marksOpen }) => ({ marksOpen: !marksOpen })),
      setDock: (dock, size = defaultDocks[dock]) => set(({ docks }) => ({ docks: { ...docks, [dock]: size } })),
      setColumnWidth: (table, column, width) => set(({ columnWidths: { [table]: before, ...others } }) => (
        { columnWidths: column && width ? { ...others, [table]: { ...before, [column]: width } } : others })),
      setLibrarySort: librarySort => set({ librarySort }),
      resetDocks: () => set(defaultLayout),
      resetSettings: () => set(defaultSettings),
    }),
    {
      name: 'rzweb-settings',
      version: 1,
      storage,
      merge,
      migrate: (persisted, version) => {
        const state = (persisted ?? {}) as Partial<SettingsState>;
        if (version < 1) {
          if ((state.theme as string) === 'light') state.theme = 'rizin-light';
          else if ((state.theme as string) === 'dark') state.theme = 'rizin-dark';
        }
        return state as SettingsState;
      },
    }
  )
);
