import { debugPlace, stageFile, type StagedFile } from '../../../mcp/src/attachedFiles';
import { pdbPath } from '../../../mcp/src/debugMatch';
import type { FileBytes } from '../../../mcp/src/fileBytes';
import { attachedTooLarge, type AttachedBytes } from '../../../mcp/src/projectExtras';
import { debugFile, type FileRole, type ProjectFile } from '../../../mcp/src/projectFiles';
import type { StoredArtifact } from '../context/types';
import { wholeBytes } from './blobSource';
import { getArtifact, hasArtifact, storable } from './contextStore';
import type { RizinModule } from './RizinLoader';

export interface NewFile {
  path: string;
  data: Uint8Array;
  // found from the content and the names that the program asks for when it is left out.
  role?: FileRole;
  projectId?: string;
}

// found holds the bytes of a file that the project lists without them.
// link names a file that another saved project holds.
export type FilesChange = { add: NewFile[] } | { link: ProjectFile } | { remove: string } | { found: Uint8Array };

export interface ListedFile extends ProjectFile {
  stored: boolean;
  // why a debug file that was just added is only another file.
  note?: string;
}

// the bytes of the listed files for a project file, once each, as far as they are there.
export async function collectBytes(files: ProjectFile[], read: (hash: string) => Promise<StoredArtifact['data'] | undefined>) {
  const found: AttachedBytes[] = [];
  for (const hash of new Set(files.map(({ sha256 }) => sha256))) {
    const data = await read(hash);
    // a large library that has a project of its own.
    if (data instanceof Blob) throw attachedTooLarge(data.size);
    if (data) found.push({ hash, data });
  }
  return found;
}

// the bytes of the files beside the open program.
export class SessionFiles {
  // what was added since the last save. a private tab keeps it nowhere else.
  private readonly added = new Map<string, StoredArtifact>();
  private readonly places = new Map<string, StagedFile>();
  private staged: StagedFile | undefined;
  // a private tab works without the browser's storage.
  library = false;

  constructor(private readonly fs: RizinModule['FS']) {}

  add({ path, sha256, size }: ProjectFile, data: Uint8Array) {
    this.saveLater([{ hash: sha256, data: storable(data), fileName: path, fileSize: size }]);
  }

  saveLater(files: StoredArtifact[]) {
    for (const file of files) this.added.set(file.hash, file);
  }

  unsaved(files: ProjectFile[]) {
    return files.flatMap(({ sha256 }) => this.added.get(sha256) ?? []);
  }

  saved(files: StoredArtifact[]) {
    for (const { hash } of files) this.added.delete(hash);
  }

  async read(hash: string) {
    return this.added.get(hash)?.data ?? (this.library ? (await getArtifact(hash))?.data : undefined);
  }

  collect(files: ProjectFile[]) {
    return collectBytes(files, hash => this.read(hash));
  }

  list(files: ProjectFile[]): Promise<ListedFile[]> {
    const stored = async (hash: string) => this.added.has(hash) || (this.library && await hasArtifact(hash));
    return Promise.all(files.map(async file => ({ ...file, stored: await stored(file.sha256) })));
  }

  // reads the debug file of a list, so that stage can put it there without waiting.
  async prepare(files: ProjectFile[], program: FileBytes, programPath: string) {
    const file = debugFile(files);
    const stored = file && !this.places.has(file.sha256) && await this.read(file.sha256);
    if (!stored) return;
    const data = await wholeBytes(stored);
    try {
      this.places.set(file.sha256, debugPlace(program, data, programPath));
    } catch { /* an imported list can name any file. this one does not belong to the program. */ }
  }

  // for the analysis. the other formats are read while the program opens.
  get pdb() {
    return this.staged && pdbPath(this.staged.identity);
  }

  // rizin reads the debug file only while it opens the program.
  stage(files: ProjectFile[]) {
    const next = this.places.get(debugFile(files)?.sha256 ?? '');
    if (next === this.staged) return;
    if (this.staged) this.fs.unlink(this.staged.path);
    if (next) stageFile(this.fs, next);
    this.staged = next;
  }

  close() {
    try {
      this.stage([]);
    } catch { /* the engine has ended */ }
    this.staged = undefined;
    this.added.clear();
    this.places.clear();
  }
}
