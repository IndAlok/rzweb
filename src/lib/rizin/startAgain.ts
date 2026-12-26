import { startFrom, type Opening, type OwnWork } from '../../../mcp/src/ownWork';
import type { AttachedBytes } from '../../../mcp/src/projectExtras';
import type { ProjectFile } from '../../../mcp/src/projectFiles';
import { savedFile, type LoadedFile } from '@/stores/fileStore';
import type { RzwebContext, StoredArtifact } from '../context/types';
import { createContext, getContext, hasArtifact } from './contextStore';
import type { RizinInstance } from './RizinInstance';

// what a new project of the same file can take from an open one.
export interface Beginning {
  // where rizin loads the file by itself.
  base: string | null;
  files: ProjectFile[];
  work: OwnWork;
  // the bytes of files that are not in the store.
  attached: (StoredArtifact & AttachedBytes)[];
}

export async function readBeginning(rizin: RizinInstance, bookmarks: RzwebContext['bookmarks']): Promise<Beginning> {
  const { files, work } = await rizin.ownWork(bookmarks);
  const attached = await Promise.all(files.map(async ({ path, sha256, size }) => {
    if (!rizin.temporary && await hasArtifact(sha256)) return [];
    const data = await rizin.projectFile(sha256);
    return data instanceof Uint8Array ? [{ hash: sha256, data, fileName: path, fileSize: size }] : [];
  }));
  return { base: rizin.ownBase, files, work, attached: attached.flat() };
}

export const startOf = ({ base, files, work, attached }: Beginning, opening: Opening) =>
  ({ ...startFrom(files, work, { ...opening, base: opening.base ?? base }), attached });

// the same way once more, so that the analysis can use what was attached later.
export async function startAgain(rizin: RizinInstance, file: LoadedFile, bookmarks: RzwebContext['bookmarks']): Promise<LoadedFile> {
  const { target, options } = file;
  const start = startOf(await readBeginning(rizin, bookmarks), { base: rizin.loadBase, target });
  const loadBase = rizin.loadBase ?? undefined;
  const source = await getContext(file.id);
  if (!source) {
    return { ...file, id: crypto.randomUUID(), tab: {}, loadedAt: Date.now(), loadBase, analysisDepth: rizin.analyzed.wanted, start, projectData: undefined };
  }
  const { notes, tags, searches, text, ending, editedFrom, analysisDepth } = source;
  return savedFile(await createContext({
    name: source.name, ending, data: { hash: source.artifactHash, size: source.fileSize }, target, loadBase, options, analysisDepth: analysisDepth || 2, notes, tags, searches, text, editedFrom,
    origin: { kind: 'fork', name: source.name }, ...start,
  }));
}
