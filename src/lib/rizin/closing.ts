import type { RizinInstance } from './RizinInstance';
import type { RizinMethod, SaveIssue } from './rizinProtocol';

export const reads = new Set<RizinMethod>([
  'getFunctionDetails', 'getXrefs', 'getCallGraph', 'getDecompilation', 'getAutocomplete', 'readMemory', 'readFileSlice',
  'mappedPage', 'searchFileBytes', 'searchRecords', 'searchMapped', 'analysisSnapshot', 'describeInstruction', 'describeFunction',
  'describeAddress', 'readComment', 'describeDecodeOverrides', 'inspectType', 'listFunctions', 'listStrings', 'readRecords', 'functionBriefing', 'compareRevision',
  'exportProject', 'exportedProject', 'findings', 'dataMarks', 'exportBinary', 'exportRange', 'copyProject', 'exportForAnalysis', 'projectFile', 'ownWork', 'matchDebugFile', 'debugNote', 'debugQuery',
  'formatSources', 'readFormats', 'calculate', 'hashFile', 'checksums', 'reloadReport', 'setWriteMode', 'settings', 'seek', 'scriptCall', 'listTools', 'readTool',
]);

type Session = Pick<RizinInstance, 'pendingSave' | 'saveIssue' | 'job' | 'changing' | 'cancelAnalysis' | 'flush'>;

export function hasUnsavedWork({ pendingSave, saveIssue, job, changing }: Omit<Session, 'cancelAnalysis' | 'flush'>) {
  return pendingSave || !!saveIssue || job?.status === 'analyzing' || changing;
}

export function describeChanges({ changes, pendingSave, saveIssue, temporary }: Pick<RizinInstance, 'changes' | 'pendingSave' | 'temporary'> & { saveIssue?: SaveIssue | null }) {
  const removed = saveIssue?.kind === 'missing';
  return [
    'Bytes: ' + (!changes.bytes ? 'as in the original file' : changes.download ? 'edited, not downloaded yet' : 'edited and downloaded'),
    'Analysis and notes: ' + (temporary ? 'only in memory' : removed ? 'only in this window' : changes.analysis || pendingSave ? 'changed since the last snapshot' : 'as in the last snapshot'),
    ...temporary ? [] : ['Project: ' + (removed ? 'no longer saved' : saveIssue?.kind === 'conflict' ? 'another window saved a newer version' : pendingSave ? 'not saved yet' : saveIssue ? 'not saved' : 'saved')],
  ].join('\n');
}

export async function saveBeforeClose(session: Session) {
  if (session.job?.status === 'analyzing') await session.cancelAnalysis();
  return await session.flush() && !session.saveIssue;
}

// saves all. asks if any remain after the limit or cannot save.
// returns the sessions to discard, or null to keep every tab.
export function saveTogether<T extends Session>(
  sessions: T[], limit: number, ask: (left: T[], failed: ReadonlySet<T>, answer: (leave: boolean) => void) => void,
) {
  return new Promise<T[] | null>(resolve => {
    const left = new Set(sessions);
    const failed = new Set<T>();
    let late = false;
    let done = false;
    const finish = (lost: T[] | null) => {
      done = true;
      clearTimeout(timer);
      resolve(lost);
    };
    const next = () => {
      if (done) return;
      if (!left.size) finish([]);
      else if (late || failed.size === left.size) ask([...left], failed, leave => finish(leave ? [...left] : null));
    };
    const timer = setTimeout(() => {
      late = true;
      next();
    }, limit);
    for (const session of sessions) void saveBeforeClose(session).catch(error => {
      if (!done) console.error('Could not save project before closing', error);
    }).then(saved => {
      if (saved) left.delete(session);
      else failed.add(session);
      next();
    });
    next();
  });
}

const names: Partial<Record<RizinMethod, string>> = {
  startAnalysis: 'the analysis', executeCommand: 'a command', runScript: 'a script', scriptCall: 'an extension', undoScript: 'an undo', getFunctionDetails: 'a listing',
  getDecompilation: 'a listing', getCallGraph: 'a call graph', getXrefs: 'references', searchFileBytes: 'a search',
  readRecords: 'a list', searchRecords: 'a search', searchMapped: 'a search', compareRevision: 'a comparison', reloadReport: 'a report', importProject: 'a restore',
  editSetting: 'a setting', readTool: 'a tool', callTool: 'a tool', changeTool: 'a change', applySignatures: 'signatures', loadRegisters: 'registers', searchRules: 'a search with rules',
  open: 'the file', describeInstruction: 'an instruction', describeFunction: 'a function', describeAddress: 'an address', readComment: 'a comment', inspectType: 'a type',
  listFunctions: 'functions', listStrings: 'strings', flags: 'flags', settings: 'settings', getAutocomplete: 'suggestions', functionBriefing: 'a summary', findings: 'a report',
  readMemory: 'bytes', readFileSlice: 'bytes', mappedPage: 'bytes', fileMaps: 'the memory map', dataMarks: 'data', formatSources: 'formats', readFormats: 'a format',
  editAnnotation: 'an edit', editFunction: 'an edit', editInstruction: 'an edit', editType: 'an edit', editTypedAddress: 'an edit',
  patchFile: 'an edit', spliceFile: 'an edit', resizeFile: 'an edit', replayEdit: 'an edit', resetImage: 'an edit',
  evaluate: 'an evaluation', calculate: 'a calculation', checksums: 'checksums', hashFile: 'checksums', matchDebugFile: 'a debug file', debugNote: 'a debug file', debugQuery: 'a debug file',
  flush: 'a save', checkpoint: 'a save', forkLive: 'a save', exportProject: 'an export', exportedProject: 'an export', exportBinary: 'an export', exportRange: 'an export',
  exportForAnalysis: 'an export', takeAnalysis: 'the result of the online server',
};

export const describeRequest = (method: RizinMethod | undefined) => (method && names[method]) || 'a request';
