import { create } from 'zustand';
import type { RzwebContext } from '@/lib/context/types';

export interface LoadedFile {
  target?: import('../../mcp/src/target').RawTarget;
  loadBase?: string;
  options?: import('../../mcp/src/startOptions').OpenedWith;
  // runs once, after the first analysis.
  starting?: import('../../mcp/src/startOptions').StartRun;
  ending?: string;
  // of a private file. a saved project knows its own.
  analysisDepth?: number;
  id: string;
  name: string;
  // the bytes of a private file, or the picked file itself when it is large. a saved project is read from the store.
  data?: Uint8Array | File;
  // what a saved project was just made from.
  picked?: File;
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

export const savedFile = ({ id, name, artifactHash, target, loadBase, options, ending, fileSize, text }: RzwebContext, picked?: File): LoadedFile =>
  ({ id, name, picked, artifactHash, target, loadBase, options, ending, text, size: fileSize, tab: {}, loadedAt: Date.now() });

// earlier versions kept the names of the last files here. the library has all of them.
try {
  localStorage.removeItem('rzweb-files');
} catch {
  // this browser stores nothing.
}

interface FileState {
  currentFile: LoadedFile | null;
  setCurrentFile: (file: LoadedFile | null) => void;
  clearCurrentFile: () => void;
}

export const useFileStore = create<FileState>()(set => ({
  currentFile: null,
  setCurrentFile: currentFile => set({ currentFile }),
  clearCurrentFile: () => set({ currentFile: null }),
}));
