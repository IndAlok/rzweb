import { create } from 'zustand';
import type { RzwebContext } from '@/lib/context/types';
import type { ProjectBundle } from '@/lib/rizin/projectBundle';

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
  // AnalysisPage hands this to RizinInstance.open().
  projectData?: Uint8Array;
}

export const savedFile = ({ id, name, artifactHash, target, fileSize, text }: RzwebContext): LoadedFile =>
  ({ id, name, artifactHash, target, text, size: fileSize, tab: {}, loadedAt: Date.now() });

// a project file where the browser keeps nothing. its byte edits are part of the file then.
export const memoryFile = ({ name, binary, rzdb, metadata }: ProjectBundle, analysisDepth: number): LoadedFile => ({
  id: crypto.randomUUID(), name, target: metadata?.target, data: binary, tab: {}, size: binary.byteLength, loadedAt: Date.now(),
  temporary: true, analysisDepth: metadata?.analysisDepth ?? analysisDepth, projectData: rzdb,
});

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
