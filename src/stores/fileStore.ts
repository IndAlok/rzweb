import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { RzwebContext } from '@/lib/context/types';

export interface LoadedFile {
  target?: import('../../mcp/src/target').RawTarget;
  loadBase?: string;
  // of a private file. a saved project knows its own.
  analysisDepth?: number;
  id: string;
  name: string;
  // the bytes of a private file, or the picked file itself when it is large. a saved project is read from the store.
  data?: Uint8Array | File;
  // what the panels remember for a tab belongs to this object. a restarted engine and a saved copy keep it.
  tab: object;
  size: number;
  loadedAt: number;
  temporary?: boolean;
  // how the text looked that these bytes come from.
  text?: import('../../mcp/src/containers/hexText').TextLayout;
  path?: string;
  artifactHash?: string;
  start?: import('@/lib/rizin/rizinProtocol').RizinFile['start'];
  // AnalysisPage hands this to RizinInstance.open().
  projectData?: Uint8Array;
}

export const savedFile = ({ id, name, artifactHash, target, loadBase, fileSize, text }: RzwebContext): LoadedFile =>
  ({ id, name, artifactHash, target, loadBase, text, size: fileSize, tab: {}, loadedAt: Date.now() });

export interface RecentFile {
  name: string;
  size: number;
  loadedAt: number;
}

interface FileState {
  currentFile: LoadedFile | null;
  recentFiles: RecentFile[];
  maxRecentFiles: number;

  setCurrentFile: (file: LoadedFile | null) => void;
  addRecentFile: (file: { name: string; size: number }) => void;
  removeRecentFile: (name: string) => void;
  clearCurrentFile: () => void;
  clearRecentFiles: () => void;
}

export const useFileStore = create<FileState>()(
  persist(
    (set, get) => ({
      currentFile: null,
      recentFiles: [],
      maxRecentFiles: 10,

      setCurrentFile: (file) => {
        set({ currentFile: file });
        if (file && !file.temporary) {
          get().addRecentFile({ name: file.name, size: file.size });
        }
      },

      addRecentFile: (file) => {
        set((state) => {
          const filtered = state.recentFiles.filter((f) => f.name !== file.name);
          const newRecent = [
            { ...file, loadedAt: Date.now() },
            ...filtered,
          ].slice(0, state.maxRecentFiles);
          return { recentFiles: newRecent };
        });
      },

      removeRecentFile: (name) => {
        set((state) => ({
          recentFiles: state.recentFiles.filter((f) => f.name !== name),
        }));
      },

      clearCurrentFile: () => set({ currentFile: null }),

      clearRecentFiles: () => set({ recentFiles: [] }),
    }),
    {
      name: 'rzweb-files',
      partialize: (state) => ({ recentFiles: state.recentFiles }),
    }
  )
);
