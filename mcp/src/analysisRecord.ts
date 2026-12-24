import { address64 } from './location.js';
import { stepIds, type Runs, type StepId } from './passes.js';
import { ToolError } from './toolError.js';

// what the project text of rizin has no place for. rizin skips a section it does not know.
export interface AnalysisRecord {
  // the starts of functions that were removed by hand.
  removed: string[];
  // the last run of each stage and pass on the whole file.
  runs: Runs;
}

const heading = '/rzweb\nanalysis=';

export function readRecord(project: Uint8Array): AnalysisRecord {
  // it is always the last section, with one line.
  const line = project.lastIndexOf(10, -2);
  const end = new TextDecoder().decode(project.subarray(Math.max(0, project.lastIndexOf(10, line - 1) + 1)));
  if (!end.startsWith(heading)) return { removed: [], runs: {} };
  try {
    const { removed, runs } = JSON.parse(end.slice(heading.length)) as { removed: unknown[]; runs: Runs };
    const starts = removed.map(address64);
    // a newer version can know more passes.
    const known = Object.entries(runs).filter(([id]) => stepIds.includes(id as StepId));
    if (starts.includes(null) || !known.every(([, run]) =>
      [run.at, run.milliseconds, run.functions, run.references, run.coverage ?? 0].every(Number.isFinite))) throw new Error();
    return { removed: starts as string[], runs: Object.fromEntries(known) };
  } catch {
    throw new ToolError('damaged-project', 'The analysis record of this project is damaged.');
  }
}

export function writeRecord(project: Uint8Array, record: AnalysisRecord) {
  if (!record.removed.length && !Object.keys(record.runs).length) return project;
  const own = new TextEncoder().encode(`${heading}${JSON.stringify(record)}\n`);
  const result = new Uint8Array(project.length + own.length);
  result.set(project);
  result.set(own, project.length);
  return result;
}
