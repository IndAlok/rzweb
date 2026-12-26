import { projectPath, type ProjectFile } from '../../../mcp/src/projectFiles';
import { matchSources, type SourceMatch } from '../../../mcp/src/sourceLines';
import { moveRecords } from '../../../mcp/src/elfCompanion';
import { debugRecords } from './debugCompanion';
import { commandOf, readTable, reportBytes } from './records';
import type { RizinInstance } from './RizinInstance';

export const sourceLimit = 4 * 2 ** 20;

// what the debug information says. its records stay when the debug file itself is missing.
async function readSources(rizin: RizinInstance, projectId: string, files: ProjectFile[], table: 'ixj' | 'ixfj') {
  const rows = readTable(table, await rizin.executeCommandDetailed(commandOf(table), reportBytes(table)), rizin.currentFile?.target);
  if (rows.length) return rows;
  const records = await debugRecords(rizin, projectId, files, new AbortController().signal);
  return records ? moveRecords(records.reports[table], rizin.ownBase, rizin.loadBase) : [];
}

export const readSourceLines = (rizin: RizinInstance, projectId: string, files: ProjectFile[]) => readSources(rizin, projectId, files, 'ixj');

// the attached text of a file that the debug information names.
export const sourceFile = <File extends ProjectFile>(files: File[], path: string) =>
  files.find(file => file.path === projectPath(path) && (file.role === 'source' || file.role === 'other'));

const offeredPath = (file: File) => file.webkitRelativePath || file.name;

// finds the files of the debug information in a folder.
export async function findSources(rizin: RizinInstance, projectId: string, files: ProjectFile[], chosen: File[]) {
  const paths = await readSources(rizin, projectId, files, 'ixfj') as string[];
  return { paths: [...new Set(paths)], matches: matchSources(paths, chosen.map(offeredPath)) };
}

export type SourcePick = Pick<SourceMatch, 'wanted'> & { from: string };

export async function attachSources(rizin: RizinInstance, picks: SourcePick[], chosen: File[]) {
  const byPath = new Map(chosen.map(file => [offeredPath(file), file]));
  const add = await Promise.all(picks.map(async ({ wanted, from }) => {
    const file = byPath.get(from)!;
    if (file.size > sourceLimit) throw new Error(`${from} is larger than 4 MiB. Choose source files up to that size.`);
    return { path: wanted, role: 'source' as const, data: new Uint8Array(await file.arrayBuffer()) };
  }));
  return rizin.projectFiles({ add });
}
