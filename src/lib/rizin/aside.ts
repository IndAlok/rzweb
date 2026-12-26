import { withReadOnlyFile } from './compareProject';
import { debugReports } from './debugCompanion';
import { libraryExports } from './linkedLibraries';
import type { RizinInstance } from './RizinInstance';
import type { Aside, AsideResult } from './toolHost';

type Probe = Pick<RizinInstance, 'evaluate' | 'readFormats' | 'executeCommand' | 'executeCommandDetailed'>;

export const answerAside = async (probe: Probe, { start, format, exports, debug }: Omit<Aside, 'file' | 'project'>): Promise<AsideResult> => ({
  evaluated: start && await probe.evaluate(start),
  format: format && await probe.readFormats(format.own, format.query, format.maps),
  exports: exports ? await libraryExports(probe) : undefined,
  debug: debug && await debugReports(probe, debug),
});

export const readAside = ({ file, project, ...ask }: Aside, signal: AbortSignal) =>
  withReadOnlyFile(file, probe => answerAside(probe, ask), signal, project, !ask.debug);
