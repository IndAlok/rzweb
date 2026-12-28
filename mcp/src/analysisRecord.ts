import { checkMaps, type MapChanges } from './fileMaps.js';
import { address64 } from './location.js';
import { stepIds, type Runs, type StepId } from './passes.js';
import { checkFiles, type ProjectFile } from './projectFiles.js';
import { readSection, sameProject } from './revision.js';
import { checkWork, type OwnWork } from './ownWork.js';
import { ToolError } from './toolError.js';

// what rizin's project text has no place for. rizin skips unknown sections.
export interface AnalysisRecord {
  removed: string[];
  runs: Runs;
  files: ProjectFile[];
  maps?: MapChanges;
  // notes of the project that this one was started from, until their places exist.
  work?: OwnWork;
}

export const emptyRecord = (): AnalysisRecord => ({ removed: [], runs: {}, files: [] });

const heading = '/rzweb\nanalysis=';

// it is always the last section, with one line.
function findRecord(project: Uint8Array) {
  const line = project.lastIndexOf(10, -2);
  const start = Math.max(0, project.lastIndexOf(10, line - 1) + 1);
  const text = new TextDecoder().decode(project.subarray(start));
  return text.startsWith(heading) ? { start, text } : null;
}

export const takeRecord = (project: Uint8Array, { files, work }: AnalysisRecord): AnalysisRecord =>
  findRecord(project) ? readRecord(project) : { ...emptyRecord(), files, work };

export function readRecord(project: Uint8Array): AnalysisRecord {
  const found = findRecord(project);
  if (!found) return emptyRecord();
  try {
    const { removed, runs, files = [], maps, work } = JSON.parse(found.text.slice(heading.length)) as
      { removed: unknown[]; runs: Runs; files?: unknown; maps?: unknown; work?: unknown };
    const starts = removed.map(address64);
    const known = Object.entries(runs).filter(([id]) => stepIds.includes(id as StepId));
    if (starts.includes(null) || !known.every(([, run]) =>
      [run.at, run.milliseconds, run.functions, run.references, run.coverage ?? 0].every(Number.isFinite))) throw new Error();
    return { removed: starts as string[], runs: Object.fromEntries(known), files: checkFiles(files),
      maps: checkMaps(maps), work: checkWork(work) };
  } catch {
    throw new ToolError('damaged-project', 'The analysis record of this project is damaged.');
  }
}

export function writeRecord(project: Uint8Array, { removed, runs, files, maps, work }: AnalysisRecord) {
  if (!removed.length && !Object.keys(runs).length && !files.length && !maps && !work) return project;
  const own = new TextEncoder().encode(`${heading}${JSON.stringify({ removed, runs, files: files.length ? files : undefined, maps, work })}\n`);
  const result = new Uint8Array(project.length + own.length);
  result.set(project);
  result.set(own, project.length);
  return result;
}

export const replaceRecord = (project: Uint8Array, record: AnalysisRecord) => writeRecord(project.subarray(0, findRecord(project)?.start), record);

const formatOf = (project: Uint8Array) => Number(/^version=(\d+)$/m.exec(readSection(project, '/') ?? '')?.[1] ?? 0);
const newerProject = 'This project was saved by a newer version of RzWeb or Rizin, and this version cannot read it. It stays as it is, and the newer version opens it.';

export function refuseNewer(project: Uint8Array, opened: Uint8Array | null) {
  if (opened?.length && formatOf(project) > formatOf(opened)) throw new ToolError('unsupported', newerProject);
}

// whether anything was done since opening. rizin analyzes differently after applying a project,
// so one without work is better left out.
export function hasWork(project: Uint8Array, opened: Uint8Array | null) {
  refuseNewer(project, opened);
  const { removed, runs } = readRecord(project);
  if (!opened?.length || removed.length || Object.keys(runs).length) return true;
  const [before, now] = [project, opened].map(text => text.subarray(0, findRecord(text)?.start));
  return !sameProject(before, now, true);
}
