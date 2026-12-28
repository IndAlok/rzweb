import { create } from 'zustand';
import type { RzwebContext } from '@/lib/context/types';

export interface LoadedFile {
  target?: import('../../mcp/src/target').RawTarget;
  loadBase?: string;
  options?: import('../../mcp/src/startOptions').OpenedWith;
  starting?: import('../../mcp/src/startOptions').StartRun;
  ending?: string;
  analysisDepth?: number;
  id: string;
  name: string;
  // private file bytes, or the picked large file. saved projects read the store.
  data?: Uint8Array | File;
  // the file a saved project was just made from.
  picked?: File;
  tab: object;
  size: number;
  loadedAt: number;
  temporary?: boolean;
  text?: import('../../mcp/src/containers/hexText').TextLayout;
  path?: string;
  artifactHash?: string;
  start?: import('@/lib/rizin/rizinProtocol').RizinFile['start'];
  projectData?: Uint8Array;
}

export const savedFile = ({ id, name, artifactHash, target, loadBase, options, ending, fileSize, text }: RzwebContext, picked?: File): LoadedFile =>
  ({ id, name, picked, artifactHash, target, loadBase, options, ending, text, size: fileSize, tab: {}, loadedAt: Date.now() });

// earlier versions kept recent names here. the library has them all.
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
