import { mainCommand, type EngineCommand, type EngineLog, type LoggedRequest } from '@/lib/rizin/engineLog';
import type { RizinMethod } from '@/lib/rizin/rizinProtocol';
import type { ActivePanel } from '@/stores';

// the questions that fill each view. the bytes of the hex view come from the file and not from a command.
const SOURCES: Partial<Record<ActivePanel, readonly RizinMethod[]>> = {
  terminal: ['executeCommand'],
  disasm: ['getFunctionDetails'],
  graph: ['getFunctionDetails'],
  decompiler: ['getDecompilation'],
  flags: ['flags'],
  explorer: ['readRecords'],
  xrefs: ['getXrefs'],
  callgraph: ['getCallGraph'],
  scripts: ['runScript', 'undoScript'],
};

// the lists that the engine reads by itself, each with the commands that one of them comes from.
const REPORTS: Partial<Record<ActivePanel, readonly string[]>> = {
  strings: ['izzj', 'izj'], imports: ['iij'], exports: ['iEj'], sections: ['iSj'], info: ['ij', 'iIj'],
};

// where the biggest answer is not the one with the rows.
const ANSWERS: Partial<Record<ActivePanel, (commands: readonly EngineCommand[]) => EngineCommand | undefined>> = {
  // settings come first, and the maps behind the records only check their places.
  explorer: commands => commands.find(({ command }) => !command.startsWith('e ')),
  // names and instructions are read for what these found.
  xrefs: commands => [...commands].reverse().find(({ command }) => /^a(fi|fx|xt)j /.test(command)),
};

// what rizin ran for the view on screen.
export function commandOf(log: EngineLog, view: ActivePanel): { request: LoggedRequest; command: EngineCommand } | null {
  const report = REPORTS[view];
  if (report) {
    // the others in its request filled other views.
    for (const request of [...log.requests].reverse()) {
      const command = request.commands.find(({ command }) => report.includes(command));
      if (command) return { request: { ...request, ms: command.ms, size: command.size }, command };
    }
    return null;
  }
  const request = log.last(SOURCES[view] ?? []);
  if (!request) return null;
  const command = ANSWERS[view]?.(request.commands) ?? mainCommand(request.commands);
  return command ? { request, command } : null;
}

// an answer can be whole although a smaller question of the same request failed.
export function trouble({ commands }: LoggedRequest) {
  if (mainCommand(commands)?.failed) return 'failed';
  const others = commands.filter(({ failed }) => failed).length;
  return others ? `${others} ${others === 1 ? 'other' : 'others'} failed` : '';
}

export const duration = (ms: number) => ms >= 9950 ? `${Math.round(ms / 1000)} s` : ms >= 995 ? `${(ms / 1000).toFixed(1)} s` : ms >= 99.5 ? `${Math.round(ms)} ms` : `${ms.toFixed(1)} ms`;

export const amount = (bytes: number) => bytes >= 2 ** 20 ? `${(bytes / 2 ** 20).toFixed(1)} MiB` : bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KiB` : `${bytes} B`;
