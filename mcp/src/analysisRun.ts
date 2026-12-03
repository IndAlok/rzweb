import { removeFunction } from './analysisInspection.js';
import { countAnalysis, dropDataBranches, findReferences } from './functionBlocks.js';
import { address64, requireAddress, requireMapped, type Address } from './location.js';
import { parseNativeJson } from './nativeJson.js';
import type { AnalysisPlan, Step, StepId } from './passes.js';
import { onlyDecoder } from './targetFacts.js';
import { ToolError, withoutFormat } from './toolError.js';

type Run = (command: string) => string;
type Range = NonNullable<AnalysisPlan['range']>;

export function requireRange(run: Run, { from, to }: Range) {
  const size = BigInt(to) - BigInt(from);
  if (size < 1n) throw new ToolError('invalid-argument', 'The range must end after its start.');
  requireMapped(parseNativeJson(run('omlj')) as unknown[], address64(from)!, Number(size), 'x');
}

const block = 4096n;
const longestPrologue = 32n;

function runInRange(run: Run, id: StepId, range: Range) {
  const [from, to] = [BigInt(requireAddress(range.from)), BigInt(requireAddress(range.to))];
  const limit = (setting: string, first: bigint, end: bigint) =>
    `@e:${setting}.in=range,${setting}.from=0x${first.toString(16)},${setting}.to=0x${end.toString(16)}`;
  if (id === 'aar') findReferences(run, [[from, to]]);
  else if (id === 'aac') run('aac ' + limit('analysis', from, to));
  else {
    // whole blocks are read, so the last has to end with the range.
    const whole = to - (to - from) % block;
    if (whole > from) run(`aap @!${block} ` + limit('search', from, whole));
    const rest = whole - longestPrologue > from ? whole - longestPrologue : from;
    if (to > whole) run(`aap @!${to - rest} ` + limit('search', rest, to));
  }
}

const functionStarts = (run: Run) => (run('aflq').match(/^0x[0-9a-f]+/gm) ?? []).map(at => address64(at)!);

export const alsoRemoved = (removed: string[], at: Address) => [...new Set([...removed, requireAddress(at)])];

// removed functions that exist again were made on purpose, or by a typed analysis command.
export function stillRemoved(run: Run, removed: string[]) {
  const starts = removed.length ? new Set(functionStarts(run)) : null;
  return removed.filter(at => !starts?.has(at));
}

// the names and types of a pdb have to be there before the first functions.
function loadPdb(run: Run, path: string) {
  try {
    run('idp ' + path);
  } catch (error) {
    const problem = error instanceof Error ? error.message : String(error);
    const name = path.slice(path.lastIndexOf('/') + 1).replace('.pdb', '');
    // rizin reports a failure also when it has read the file. then its names are there.
    if (problem.includes('Command failed') && Number(run(`fl @F:symbols~pdb.${name}.?`))) return;
    throw new Error(`Rizin could not read the PDB file (${problem}). Remove it from the project to analyze without it.`);
  }
}

function readGo(run: Run) {
  try {
    run('goresym');
  } catch (error) {
    const { message } = error as Error;
    if (/no file is open/.test(message)) throw new ToolError('unsupported', withoutFormat);
    if (!/no valid pclntab|unrecognized object file/.test(message)) throw error;
    throw new ToolError('unsupported', 'This file has no function table of Go. The pass works only on programs written in Go.');
  }
}

export function takeStep(run: Run, id: StepId, removed: string[], range?: Range, pdb?: string): Step {
  const started = performance.now();
  if (pdb && id === 'aa') loadPdb(run, pdb);
  // rizin refuses to analyze for such a processor. it has nothing to find, and the project says so.
  if (onlyDecoder(run)) return { id, again: [], result: { ...countAnalysis(run), at: Date.now(), milliseconds: Math.round(performance.now() - started) } };
  if (range) runInRange(run, id, range);
  else if (id === 'goresym') readGo(run);
  else try {
    run(id);
  } catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith("Couldn't find any functions")) throw error;
    throw new ToolError('not-found', 'It needs functions, and none is known here. af @ <address> defines one.');
  }
  if (id === 'aaa' || id === 'aaaa' || id === 'aar') dropDataBranches(run);
  const found = removed.length ? functionStarts(run).filter(at => removed.includes(at)) : [];
  for (const at of found) removeFunction(run, at);
  return { id, again: found, result: { ...countAnalysis(run), at: Date.now(), milliseconds: Math.round(performance.now() - started) } };
}

// collects the functions that a command or script removes. af-* starts over.
export function watchRemovals(run: Run, source: string, removed: string[]): () => string[] {
  if (/\baf-\*/.test(source)) return () => [];
  if (!/\baf-/.test(source)) return () => removed;
  const before = functionStarts(run);
  return () => {
    const left = new Set(functionStarts(run));
    return [...removed, ...before.filter(at => !left.has(at) && !removed.includes(at))];
  };
}
