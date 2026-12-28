export type Verdict = 'works' | 'needs a step' | 'not here' | 'open';
export type Row = {
  command: string; call?: string; file?: string; verdict: Verdict; level?: number;
  before?: string[]; after?: string; sees?: string; step?: string; log?: string; refused?: string; only?: 'page'; reason?: string;
};
export type Answer = { output: string; error?: string; log?: string; note?: string; advice?: string };
export type Run = (command: string) => Promise<Answer>;
type Why = (command: string) => string | undefined;
export function pattern(text: string): RegExp;
export function rowsOf(table: Row[], part?: number, parts?: number, where?: 'page' | 'server'): Row[];
export function faults(row: Row, run: Run, why: Why): Promise<string[]>;
export function tryRows(rows: Row[], open: (file: string, level: number) => Promise<Run>, why: Why): Promise<string[]>;
