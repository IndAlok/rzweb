import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { toast } from 'sonner';
import type { ThemeId } from '@/lib/themes';

export type Theme = ThemeId | 'system';

interface SettingsState {
  theme: Theme;
  terminalFontSize: number;
  terminalScrollback: number;
  terminalCursorBlink: boolean;
  terminalAutocompleteMinChars: number;
  terminalAutocompleteMaxResults: number;
  terminalHistory: 'project' | 'shared';
  terminalScreenReader: boolean;
  analysisDepth: number;
  ioCache: boolean;
  maxOutputSizeMb: number;
  showLineNumbers: boolean;
  showSourceLines: boolean;
  hexBytesPerRow: number;
  cacheVersions: boolean;
  noAnalysis: boolean;
  sidebarOpen: boolean;
  // in percent, beside or above the main view. the page has a default for each.
  sidebarSize: { horizontal?: number; vertical?: number };

  setTheme: (theme: Theme) => void;
  setTerminalFontSize: (size: number) => void;
  setTerminalScrollback: (lines: number) => void;
  setTerminalCursorBlink: (blink: boolean) => void;
  setTerminalAutocompleteMinChars: (chars: number) => void;
  setTerminalAutocompleteMaxResults: (count: number) => void;
  setTerminalHistory: (scope: 'project' | 'shared') => void;
  setTerminalScreenReader: (enabled: boolean) => void;
  setAnalysisDepth: (depth: number) => void;
  setIoCache: (enabled: boolean) => void;
  setMaxOutputSizeMb: (size: number) => void;
  setShowLineNumbers: (show: boolean) => void;
  setShowSourceLines: (show: boolean) => void;
  setHexBytesPerRow: (bytes: number) => void;
  setCacheVersions: (cache: boolean) => void;
  setNoAnalysis: (enabled: boolean) => void;
  toggleSidebar: () => void;
  setSidebarSize: (size: SettingsState['sidebarSize']) => void;
  resetSidebar: () => void;
  // all but the sidebar, which belongs to the layout.
  resetSettings: () => void;
}

const defaultSettings = {
  theme: 'rizin-dark' as Theme,
  terminalFontSize: 14,
  terminalScrollback: 10000,
  terminalCursorBlink: true,
  terminalAutocompleteMinChars: 2,
  terminalAutocompleteMaxResults: 12,
  terminalHistory: 'project' as const,
  terminalScreenReader: false,
  analysisDepth: 2,
  ioCache: true,
  maxOutputSizeMb: 16,
  showLineNumbers: true,
  showSourceLines: false,
  hexBytesPerRow: 16,
  cacheVersions: true,
  noAnalysis: false,
};

const defaultSidebar = { sidebarOpen: true, sidebarSize: {} };

// a setting that cannot be saved still applies in this window.
const storage = createJSONStorage<SettingsState>(() => {
  const saved = window.localStorage;
  return {
    getItem: (name) => saved.getItem(name),
    removeItem: (name) => saved.removeItem(name),
    setItem: (name, value) => {
      try {
        saved.setItem(name, value);
      } catch {
        toast.error('Settings not saved', {
          id: 'settings-not-saved',
          description: 'Browser storage is full. The change applies until you close this page.',
        });
      }
    },
  };
});

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      ...defaultSettings,
      ...defaultSidebar,

      setTheme: (theme) => set({ theme }),
      setTerminalFontSize: (terminalFontSize) => set({ terminalFontSize }),
      setTerminalScrollback: (terminalScrollback) => set({ terminalScrollback }),
      setTerminalCursorBlink: (terminalCursorBlink) => set({ terminalCursorBlink }),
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
      setShowSourceLines: (showSourceLines) => set({ showSourceLines }),
      setHexBytesPerRow: (hexBytesPerRow) => set({ hexBytesPerRow }),
      setCacheVersions: (cacheVersions) => set({ cacheVersions }),
      setNoAnalysis: (noAnalysis) => set({ noAnalysis }),
      toggleSidebar: () => set(({ sidebarOpen }) => ({ sidebarOpen: !sidebarOpen })),
      setSidebarSize: (size) => set(({ sidebarSize }) => ({ sidebarSize: { ...sidebarSize, ...size } })),
      resetSidebar: () => set(defaultSidebar),
      resetSettings: () => set(defaultSettings),
    }),
    {
      name: 'rzweb-settings',
      version: 1,
      storage,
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
