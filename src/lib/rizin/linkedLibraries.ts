import { libraryFile, readExports, readVersions, type LibraryExports, type LinkedLibrary } from '../../../mcp/src/libraries';
import type { ProjectFile } from '../../../mcp/src/projectFiles';
import type { RzwebContext } from '../context/types';
import { withReadOnlyFile } from './compareProject';
import { listContextsForHash } from './contextStore';
import { parseRecords } from './records';
import type { RizinInstance } from './RizinInstance';
import type { ListedFile } from './sessionFiles';

export interface SavedLibrary extends LinkedLibrary {
  file: ListedFile;
  // the saved project of exactly this file.
  project?: RzwebContext;
}

// by content, so that a library is read once.
const known = new Map<string, LibraryExports>();

export async function libraryExports(library: Pick<RizinInstance, 'executeCommand'>) {
  const answers = new Map<string, string>();
  for (const command of ['iIj', 'isj', 'iVj']) answers.set(command, await library.executeCommand(command));
  return readExports(command => answers.get(command)!);
}

async function exportsOf(rizin: RizinInstance, { path, sha256 }: ListedFile) {
  const earlier = known.get(sha256);
  if (earlier) return earlier;
  const data = await rizin.projectFile(sha256);
  if (!data) return null;
  const found = await withReadOnlyFile({ name: path, data }, libraryExports);
  known.set(sha256, found);
  return found;
}

export async function libraryProject({ sha256, projectId }: ProjectFile) {
  const projects = (await listContextsForHash(sha256)).filter(({ target }) => !target).sort((a, b) => b.updatedAt - a.updatedAt);
  return projects.find(({ id }) => id === projectId) ?? projects[0];
}

export async function symbolVersions(rizin: RizinInstance) {
  const output = await rizin.executeCommand('iVj');
  return readVersions(() => output);
}

// the libraries of the program that the project has, in the order in which a loader asks them.
export async function linkedLibraries(rizin: RizinInstance): Promise<SavedLibrary[]> {
  const [names, files] = [parseRecords('ilj', await rizin.executeCommand('ilj')) as string[], await rizin.projectFiles()];
  const found: SavedLibrary[] = [];
  for (const name of names) {
    const file = libraryFile(files, name);
    const exports = file && await exportsOf(rizin, file);
    if (!exports) continue;
    const project = rizin.temporary ? undefined : await libraryProject(file);
    found.push({ ...exports, file, project, loadBase: project?.loadBase });
  }
  return found;
}
