import { debugPlace, stageFile, type StagedFile } from '../../../mcp/src/attachedFiles';
import { pdbPath } from '../../../mcp/src/debugMatch';
import { wholeFileBytes, type FileBytes } from '../../../mcp/src/fileBytes';
import { attachedTooLarge, type AttachedBytes } from '../../../mcp/src/projectExtras';
import { debugFile, type FileRole, type ProjectFile } from '../../../mcp/src/projectFiles';
import type { StoredArtifact } from '../context/types';
import { wholeBytes } from './blobSource';
import { getArtifact, hasArtifact, storable } from './contextStore';
import type { RizinModule } from './RizinLoader';

export interface NewFile {
  path: string;
  data: Uint8Array;
  role?: FileRole;
  projectId?: string;
}

export type FilesChange = { add: NewFile[] } | { link: ProjectFile } | { remove: string } | { found: Uint8Array };

export interface ListedFile extends ProjectFile {
  stored: boolean;
  note?: string;
}

export async function collectBytes(files: ProjectFile[], read: (hash: string) => Promise<StoredArtifact['data'] | undefined>) {
  const found: AttachedBytes[] = [];
  for (const hash of new Set(files.map(({ sha256 }) => sha256))) {
    const data = await read(hash);
    if (data instanceof Blob) throw attachedTooLarge(data.size);
    if (data) found.push({ hash, data });
  }
  return found;
}

export class SessionFiles {
  private readonly added = new Map<string, StoredArtifact>();
  // the browser can drop these while the project is open.
  private readonly held = new Map<string, Blob>();
  private readonly places = new Map<string, StagedFile>();
  private staged: StagedFile | undefined;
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
    for (const { hash, data } of files) {
      this.hold(hash, data);
      this.added.delete(hash);
    }
  }

  private hold(hash: string, data: StoredArtifact['data']) {
    if (!this.held.has(hash)) this.held.set(hash, data instanceof Blob ? data : new Blob([data as Uint8Array<ArrayBuffer>]));
  }

  async read(hash: string) {
    const added = this.added.get(hash)?.data;
    if (added || !this.library) return added;
    const stored = (await getArtifact(hash))?.data;
    if (stored) this.hold(hash, stored);
    const held = this.held.get(hash);
    return stored ?? (held && held.size <= wholeFileBytes ? wholeBytes(held) : held);
  }

  async unstored(files: ProjectFile[]) {
    const found = [];
    for (const hash of new Set(files.map(({ sha256 }) => sha256))) {
      const data = await hasArtifact(hash) ? undefined : await this.read(hash);
      if (data) found.push({ hash, data });
    }
    return found;
  }

  collect(files: ProjectFile[]) {
    return collectBytes(files, hash => this.read(hash));
  }

  list(files: ProjectFile[]): Promise<ListedFile[]> {
    const stored = async (hash: string) => this.added.has(hash) || this.held.has(hash) || (this.library && await hasArtifact(hash));
    return Promise.all(files.map(async file => ({ ...file, stored: await stored(file.sha256) })));
  }

  // read ahead so stage does not wait.
  async prepare(files: ProjectFile[], program: FileBytes, programPath: string) {
    const file = debugFile(files);
    const stored = file && !this.places.has(file.sha256) && await this.read(file.sha256);
    if (!stored) return;
    const data = await wholeBytes(stored);
    try {
      this.places.set(file.sha256, debugPlace(program, data, programPath));
    } catch { /* imported lists can name any file. this one is not the program's. */ }
  }

  // other formats are read on open.
  get pdb() {
    return this.staged && pdbPath(this.staged.identity);
  }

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
    this.held.clear();
    this.places.clear();
  }
}
