import { mayBeDebugFile, pdbPath, type DebugIdentity } from '../../../mcp/src/debugMatch';
import { currentRecords, debugProblem, describeRecords, keepsRecords, readDebugRecords, type CompanionRecords } from '../../../mcp/src/elfCompanion';
import { requireComplete } from '../../../mcp/src/command';
import { FileBytes } from '../../../mcp/src/fileBytes';
import { debugFile, type ProjectFile } from '../../../mcp/src/projectFiles';
import { codeOf } from '../../../mcp/src/toolError';
import { computeFileHash } from './analysisCache';
import { wholeBytes } from './blobSource';
import { withReadOnlyFile } from './compareProject';
import { getArtifact, readDebugCompanion, rememberDebugCompanion } from './contextStore';
import { commandOf, reportBytes } from './records';
import type { RizinInstance } from './RizinInstance';
import type { FilesChange, NewFile } from './sessionFiles';

// of private tabs, and those that are too many to store.
const heldRecords = new WeakMap<RizinInstance, CompanionRecords>();
const tables: string[] = (['ixfj', 'ixj', 'isj'] as const).map(commandOf);

export async function debugReports(probe: Pick<RizinInstance, 'executeCommandDetailed'>, identity: DebugIdentity) {
  const pdb = pdbPath(identity);
  const commands = pdb ? ['idpij ' + pdb] : tables;
  const output = await Promise.all(commands.map(async command => requireComplete(await probe.executeCommandDetailed(command, reportBytes(command)))));
  return readDebugRecords(command => output[commands.indexOf(command)], identity);
}

type Read = Pick<CompanionRecords, 'identity' | 'reports'>;
// of the file that was just added. a large one takes a minute.
const justRead = new WeakMap<RizinInstance, Read & { sha256: string }>();

async function readDebugFile(rizin: RizinInstance, file: ProjectFile, data: Uint8Array, signal?: AbortSignal): Promise<Read> {
  const program = rizin.currentFile!;
  const { identity, data: part } = await rizin.matchDebugFile(data);
  const pdb = pdbPath(identity);
  const beside = { files: [file], attached: [{ hash: file.sha256, data, fileName: file.path, fileSize: file.size }] };
  const bytes = pdb && (rizin.temporary ? program.data : (await getArtifact(rizin.fileHash))?.data);
  try {
    return { identity, reports: await withReadOnlyFile(bytes ? { name: program.name, ending: program.ending, data: bytes, start: beside } : { name: file.path, data: part },
      probe => debugReports(probe, identity), signal, undefined, false) };
  } catch (error) {
    throw debugProblem(error, data);
  }
}

// one that needs too much memory would end the engine of the tab, so an engine of its own reads it first.
export async function tryDebugFiles(rizin: RizinInstance, change: FilesChange) {
  if (rizin.currentFile?.target) return;
  const chosen: Omit<NewFile, 'path'>[] = 'add' in change ? change.add : 'found' in change ? [{ data: change.found }] : [];
  for (const { role, data } of chosen) {
    if (role ? role !== 'debug' : !mayBeDebugFile(FileBytes.of(data))) continue;
    const sha256 = await computeFileHash(data);
    try {
      justRead.set(rizin, { sha256, ...await readDebugFile(rizin, { path: 'debug', role: 'debug', sha256, size: data.length, addedAt: 0 }, data) });
    } catch (error) {
      // the change itself tells what else is wrong with the file.
      if (codeOf(error) === 'too-large') throw error;
    }
  }
}

// what the debug file of a project says. it is read from the bytes once, and stays with a project that lost them.
export async function debugRecords(rizin: RizinInstance, projectId: string, files: ProjectFile[], signal: AbortSignal): Promise<CompanionRecords | null> {
  const program = rizin.currentFile;
  if (!program || program.target) return null;
  const saved = currentRecords(heldRecords.get(rizin), files) ?? (rizin.temporary ? undefined : currentRecords(await readDebugCompanion(projectId), files));
  const listed = debugFile(files);
  const stored = !saved && listed && await rizin.projectFile(listed.sha256);
  signal.throwIfAborted();
  if (!listed || !stored) return saved ?? null;
  const read = justRead.get(rizin);
  const { identity, reports } = read?.sha256 === listed.sha256 ? read : await readDebugFile(rizin, listed, await wholeBytes(stored), signal);
  signal.throwIfAborted();
  justRead.delete(rizin);
  const records = describeRecords(listed, identity, reports);
  const keeps = keepsRecords(reports);
  if (rizin.temporary || !keeps) heldRecords.set(rizin, records);
  if (!rizin.temporary) await rememberDebugCompanion(projectId, rizin.fileHash, keeps ? records : null);
  return records;
}
