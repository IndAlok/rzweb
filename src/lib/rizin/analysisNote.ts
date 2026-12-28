import { countText, lacksNames, missingText } from '../../../mcp/src/passes';
import { stages } from '../../../mcp/src/stages';
import type { AnalysisJob } from '../context/types';
import type { RizinInstance } from './RizinInstance';
import type { RizinStateSnapshot } from './rizinProtocol';

interface Analysis {
  state: RizinStateSnapshot['analysisState'];
  analyzed: RizinStateSnapshot['analyzed'];
  job: Pick<AnalysisJob, 'status' | 'phase' | 'message'> | null;
  edited: boolean;
  stopped: boolean;
}

const kept = 'What you named, marked or removed stays as it is.';

export function analysisNote({ state, analyzed: { depth, wanted, runs }, job, edited, stopped }: Analysis) {
  const last = depth ? runs[stages[depth - 1]] : undefined;
  const detail = [last && `So far ${countText(last)}.`, depth && missingText(depth, wanted, runs)].filter(Boolean).join(' ');
  if (job?.status === 'failed') {
    return { text: /failed|^Analysis/i.test(job.message) ? job.message : 'Analysis failed. ' + job.message, detail };
  }
  if (job?.phase === 'cancelled') return { text: job.message, detail };
  if (state === 'new') return stopped ? { text: 'Analysis was stopped before it finished.', detail } : null;
  if (state === 'complete') return null;
  if (!edited && !depth && runs[stages[0]])
    return { text: 'This project was analyzed with an earlier engine or other settings.', detail: 'Everything it found is here. Continue the analysis to bring it up to date. ' + kept };
  if (!edited && lacksNames(depth, wanted, runs)) return { text: 'The analysis could not read all signatures.', detail };
  return edited
    ? { text: 'This file has been edited, so its analysis can be out of date.', detail: kept }
    : { text: 'The saved analysis is not complete for the current depth and engine.', detail };
}

export const noteOf = (instance: RizinInstance, stopped: boolean) => analysisNote({
  state: instance.analysisState, analyzed: instance.analyzed, job: instance.job, stopped,
  edited: instance.isDirty || instance.edits.undo || instance.edits.redo,
});
