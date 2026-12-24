import { analysisStages, stages } from './stages.js';
import { ToolError } from './toolError.js';

export const depths = {
  aa: { name: 'Basic', cost: 'Fastest.', adds: 'functions at symbols and entry points' },
  aaa: { name: 'Full', cost: 'Slower, recommended.', adds: 'functions that only calls lead to, references, names, variable types and classes' },
  aaaa: { name: 'Deep', cost: 'Slowest.', adds: 'functions that nothing leads to, found by their first instructions' },
} as const;

interface Pass {
  name: string;
  adds: string;
  // the first depth that has it.
  depth?: number;
  needs?: PassId;
  range?: true;
}
export type PassId = 'aac' | 'aap' | 'aar' | 'aav' | 'aan' | 'aaft' | 'aat' | 'aanr' | 'avrr';

// the parts of the depths that can run alone, in the order of rizin.
export const passes: Record<PassId, Pass> = {
  aac: { name: 'Functions behind calls', adds: 'Functions that only calls lead to.', depth: 2, range: true },
  aap: { name: 'Functions by first instructions', adds: 'Functions that nothing leads to. Can take data for code.', depth: 3, range: true },
  aar: { name: 'References', adds: 'What the code refers to, also outside of functions.', depth: 2, range: true },
  aav: { name: 'Addresses in data', adds: 'References from addresses that are stored in the file. Finds nothing on MIPS.' },
  aan: { name: 'Function names', adds: 'Names after the strings and calls in a function.', depth: 2, needs: 'aar' },
  aaft: { name: 'Variable types', adds: 'Types of variables from the functions they are passed to. Slow.', depth: 2 },
  aat: { name: 'Global variable types', adds: 'Members of typed global variables in the code that uses them. Slow.' },
  aanr: { name: 'Calls that never return', adds: 'The end of functions after such calls.', depth: 2 },
  avrr: { name: 'Classes', adds: 'Classes from the type information of C++ code.', depth: 2, needs: 'aar' },
};
export const passIds = Object.keys(passes) as [PassId, ...PassId[]];

export type StepId = (typeof stages)[number] | PassId;
export const stepIds: StepId[] = [...stages, ...passIds];

export interface AnalysisPlan {
  depth?: number;
  // from the first stage, also when the project has this depth already.
  again?: boolean;
  // instead of a depth.
  passes?: PassId[];
  // the end is exclusive.
  range?: { from: string; to: string };
}

export interface Counts {
  functions: number;
  references: number;
  // percent of the code that belongs to functions. null in a file without code.
  coverage: number | null;
}
export interface StepResult extends Counts {
  at: number;
  milliseconds: number;
}
export type Runs = Partial<Record<StepId, StepResult>>;

export interface Step {
  id: StepId;
  result: StepResult;
  // the removed functions that it found again.
  again: string[];
}

// passes also run what they need when it never ran. a range stays as small as it was asked for.
export function planSteps(plan: AnalysisPlan, reached: number, runs: Runs, depth: number): StepId[] {
  if (!plan.passes && !plan.range) return analysisStages(plan.depth ?? depth, plan.again ? 0 : reached);
  const chosen = plan.passes ?? passIds.filter(id => passes[id].range);
  if (!chosen.length) throw new ToolError('invalid-argument', 'Choose at least one pass.');
  const all = new Set(chosen);
  if (plan.range) {
    const whole = chosen.filter(id => !passes[id].range);
    if (whole.length) throw new ToolError('invalid-argument', whole.join(', ') + ' cannot be limited to a range.');
  } else {
    for (const id of all) {
      const { needs } = passes[id];
      if (needs && !runs[needs] && reached < passes[needs].depth!) all.add(needs);
    }
  }
  const first: StepId[] = plan.range || reached || runs.aa ? [] : ['aa'];
  return [...first, ...passIds.filter(id => all.has(id))];
}

// what an edit did to a function and to the whole project.
type Measure = 'Bytes' | 'Blocks' | 'Functions' | 'References';
export type Delta = Record<`before${Measure}` | `after${Measure}`, number>;

const number = new Intl.NumberFormat('en-US');

export function countText({ functions, references, coverage }: Counts, before?: Counts) {
  const amount = (name: 'function' | 'reference', now: number, then = 0) => {
    const more = now - then;
    return `${number.format(now)} ${name}${now === 1 ? '' : 's'}` + (then && more ? ` (${number.format(Math.abs(more))} ${more > 0 ? 'more' : 'fewer'})` : '');
  };
  return [amount('function', functions, before?.functions), amount('reference', references, before?.references),
    ...(coverage === null ? [] : [coverage + '% of the code in functions'])].join(', ');
}

export function withDelta(text: string, delta?: Delta) {
  if (!delta) return text;
  const from = (key: Measure) => `from ${number.format(delta[`before${key}`])} to ${number.format(delta[`after${key}`])}`;
  const differs = (key: Measure) => delta[`before${key}`] !== delta[`after${key}`];
  // a new or removed function has no size to compare.
  const both = delta.beforeBlocks && delta.afterBlocks;
  const changes = [both && differs('Bytes') && `size ${from('Bytes')} bytes`, both && differs('Blocks') && 'blocks ' + from('Blocks'),
    differs('Functions') && 'functions ' + from('Functions'), differs('References') && 'references ' + from('References')].filter(Boolean);
  return changes.length ? text + ': ' + changes.join(', ') : text;
}

export function timeText(milliseconds: number) {
  const seconds = milliseconds / 1000;
  return seconds < 0.1 ? 'under 0.1 s' : seconds < 10 ? seconds.toFixed(1) + ' s' : seconds < 120 ? Math.round(seconds) + ' s' : Math.round(seconds / 60) + ' min';
}

export function stepsText(steps: Step[], before?: Counts) {
  const { result } = steps[steps.length - 1];
  const time = steps.reduce((sum, step) => sum + step.result.milliseconds, 0);
  const again = new Set(steps.flatMap(step => step.again)).size;
  return `${countText(result, before)}. Took ${timeText(time)}.` + (!again ? ''
    : again === 1 ? ' A function that you removed was found again and removed.'
      : ` ${number.format(again)} functions that you removed were found again and removed.`);
}

// what the stages after the last finished one would add.
export function missingText(reached: number, wanted: number) {
  const missing = stages.slice(reached, wanted).map(stage => `${depths[stage].adds} (${stage})`);
  return missing.length ? 'Still missing: ' + missing.join(', and ') + '.' : '';
}
