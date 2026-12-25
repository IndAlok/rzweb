import { companionByteLimit, readDebugRecords, type CompanionRecords } from '../../../mcp/src/elfCompanion';
import { withReadOnlyFile } from './compareProject';
import type { RizinInstance } from './RizinInstance';

export const privateCompanions = new WeakMap<RizinInstance, CompanionRecords>();

export async function loadDebugCompanion(rizin: RizinInstance, file: File, signal?: AbortSignal): Promise<CompanionRecords> {
  if (file.size > companionByteLimit) throw new Error('Choose a debug file up to 32 MiB.');
  const data = new Uint8Array(await file.arrayBuffer());
  signal?.throwIfAborted();
  const identity = await rizin.matchDebugFile(data);
  signal?.throwIfAborted();
  const reports = await withReadOnlyFile({ name: 'companion.elf', data }, async probe => {
    const commands = ['ixfj', 'ixj', 'isj'] as const;
    const output = await Promise.all(commands.map(cmd => probe.executeCommand(cmd)));
    return readDebugRecords(command => output[commands.indexOf(command as typeof commands[number])]);
  }, signal);
  return { reports, fileName: file.name, identity };
}
