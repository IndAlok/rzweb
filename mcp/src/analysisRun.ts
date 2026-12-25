import { removeFunction } from './analysisInspection.js';
import { countAnalysis, dropDataBranches, findReferences } from './functionBlocks.js';
import { address64, requireAddress, requireMapped, type Address } from './location.js';
import { parseNativeJson } from './nativeJson.js';
import type { AnalysisPlan, Step, StepId } from './passes.js';
import { ToolError } from './toolError.js';

type Run = (command: string) => string;
type Range = NonNullable<AnalysisPlan['range']>;

export function requireRange(run: Run, { from, to }: Range) {
  const first = requireAddress(from);
  const size = BigInt(requireAddress(to)) - BigInt(first);
  if (size < 1n) throw new ToolError('invalid-argument', 'The range must end after its start.');
  requireMapped(parseNativeJson(run('omlj')) as unknown[], first, Number(size), 'x');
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
    // it reads whole blocks, so the last one has to end with the range.
    const whole = to - (to - from) % block;
    if (whole > from) run(`aap @!${block} ` + limit('search', from, whole));
    const rest = whole - longestPrologue > from ? whole - longestPrologue : from;
    if (to > whole) run(`aap @!${to - rest} ` + limit('search', rest, to));
  }
}

const functionStarts = (run: Run) => (run('aflq').match(/^0x[0-9a-f]+/gm) ?? []).map(at => address64(at)!);

export const alsoRemoved = (removed: string[], at: Address) => [...new Set([...removed, requireAddress(at)])];

// removed functions that exist again were created on purpose, or by an analysis typed as a command.
export function stillRemoved(run: Run, removed: string[]) {
  const starts = removed.length ? new Set(functionStarts(run)) : null;
  return removed.filter(at => !starts?.has(at));
}

// one stage or pass. functions that were removed by hand stay away.
export function takeStep(run: Run, id: StepId, removed: string[], range?: Range): Step {
  const started = performance.now();
  if (range) runInRange(run, id, range);
  else run(id);
  if (id === 'aaa' || id === 'aaaa' || id === 'aar') dropDataBranches(run);
  const found = removed.length ? functionStarts(run).filter(at => removed.includes(at)) : [];
  for (const at of found) removeFunction(run, at);
  return { id, again: found, result: { ...countAnalysis(run), at: Date.now(), milliseconds: Math.round(performance.now() - started) } };
}

// the functions that a typed command or a script removes. after af-* everything starts over.
export function watchRemovals(run: Run, source: string, removed: string[]): () => string[] {
  if (/\baf-\*/.test(source)) return () => [];
  if (!/\baf-/.test(source)) return () => removed;
  const before = functionStarts(run);
  return () => {
    const left = new Set(functionStarts(run));
    return [...removed, ...before.filter(at => !left.has(at) && !removed.includes(at))];
  };
}
