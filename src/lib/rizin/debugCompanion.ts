import { pdbPath, type DebugIdentity } from '../../../mcp/src/debugMatch';
import { currentRecords, describeRecords, readDebugRecords, type CompanionRecords } from '../../../mcp/src/elfCompanion';
import { debugFile, type ProjectFile } from '../../../mcp/src/projectFiles';
import { withReadOnlyFile } from './compareProject';
import { getArtifact, readDebugCompanion, rememberDebugCompanion } from './contextStore';
import { commandOf } from './records';
import type { RizinInstance } from './RizinInstance';

const privateRecords = new WeakMap<RizinInstance, CompanionRecords>();
const tables: string[] = (['ixfj', 'ixj', 'isj'] as const).map(commandOf);

export async function debugReports(probe: Pick<RizinInstance, 'executeCommand'>, identity: DebugIdentity) {
  const pdb = pdbPath(identity);
  const commands = pdb ? ['idpij ' + pdb] : tables;
  const output = await Promise.all(commands.map(command => probe.executeCommand(command)));
  return readDebugRecords(command => output[commands.indexOf(command)], identity);
}

// what the debug file of a project says. it is read from the bytes once, and stays with a project that lost them.
export async function debugRecords(rizin: RizinInstance, projectId: string, files: ProjectFile[], signal: AbortSignal): Promise<CompanionRecords | null> {
  const program = rizin.currentFile;
  if (!program || program.target) return null;
  const saved = currentRecords(rizin.temporary ? privateRecords.get(rizin) : await readDebugCompanion(projectId), files);
  const listed = debugFile(files);
  const data = !saved && listed && await rizin.projectFile(listed.sha256);
  signal.throwIfAborted();
  if (!listed || !(data instanceof Uint8Array)) return saved ?? null;
  const { identity, data: part } = await rizin.matchDebugFile(data);
  const pdb = pdbPath(identity);
  const beside = { files: [listed], attached: [{ hash: listed.sha256, data, fileName: listed.path, fileSize: listed.size }] };
  const bytes = pdb && (rizin.temporary ? program.data : (await getArtifact(rizin.fileHash))?.data);
  const reports = await withReadOnlyFile(bytes ? { name: program.name, ending: program.ending, data: bytes, start: beside } : { name: listed.path, data: part }, probe => debugReports(probe, identity), signal);
  const records = describeRecords(listed, identity, reports);
  signal.throwIfAborted();
  if (rizin.temporary) privateRecords.set(rizin, records);
  else await rememberDebugCompanion(projectId, rizin.fileHash, records);
  return records;
}
