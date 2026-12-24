import { mainCommand, type EngineCommand, type EngineLog, type LoggedRequest } from '@/lib/rizin/engineLog';
import type { RizinMethod } from '@/lib/rizin/rizinProtocol';
import type { ActivePanel } from '@/stores';

// the questions that fill each view. null is work of the engine itself, such as opening the file.
const SOURCES: Record<ActivePanel, readonly (RizinMethod | null)[]> = {
  terminal: ['executeCommand'],
  disasm: ['getFunctionDetails'],
  graph: ['getFunctionDetails'],
  decompiler: ['getDecompilation'],
  hex: ['readFileSlice', 'searchFileBytes', 'patchFile'],
  strings: ['reloadReport', 'open', null],
  imports: ['reloadReport', 'open', null],
  exports: ['reloadReport', 'open', null],
  sections: ['reloadReport', 'open', null],
  info: ['reloadReport', 'open', null],
  flags: ['flags'],
  explorer: ['reloadReport', 'searchRecords', 'open', null],
  xrefs: ['getXrefs'],
  callgraph: ['getCallGraph'],
  scripts: ['runScript', 'undoScript'],
};

// what rizin ran for the view on screen.
export function commandOf(log: EngineLog, view: ActivePanel): { request: LoggedRequest; command: EngineCommand } | null {
  const request = log.last(SOURCES[view]);
  const command = request && mainCommand(request.commands);
  return command ? { request, command } : null;
}

// an answer can be whole although a smaller question of the same request failed.
export function trouble({ commands }: LoggedRequest) {
  if (mainCommand(commands)?.failed) return 'failed';
  const others = commands.filter(({ failed }) => failed).length;
  return others ? `${others} ${others === 1 ? 'other' : 'others'} failed` : '';
}

export const duration = (ms: number) => ms >= 9950 ? `${Math.round(ms / 1000)} s` : ms >= 995 ? `${(ms / 1000).toFixed(1)} s` : ms >= 99.5 ? `${Math.round(ms)} ms` : `${ms.toFixed(1)} ms`;

export const amount = (bytes: number) => bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : bytes >= 1000 ? `${(bytes / 1000).toFixed(1)} kB` : `${bytes} B`;
