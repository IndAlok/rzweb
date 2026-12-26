import { decodeComments, decodeMarkedText, nativeComments } from './annotation.js';
import { compareVariables, typeRows, variableRows, type VariablePair } from './annotationComparison.js';
import { comparedTarget, sameProcessor, sideWarnings, targetWarnings, type ComparedSide, type ComparedTarget } from './comparedSide.js';
import { address64, addressValue, requireAddress, type Address } from './location.js';
import type { FlagName } from './flagNames.js';
import { withSpace } from './flags.js';
import { align, compareFunctionEvidence, filePositions, hasHeader, sectionPositions, type FunctionEvidence, type UnreadFunction } from './functionComparison.js';
import { parseNativeJson } from './nativeJson.js';
import { hintParts, sentence } from './operandHints.js';
import { compareReferences } from './referenceComparison.js';
import type { RawTarget } from './target.js';

type Run = (command: string) => string;
type NativeRow = Record<string, unknown>;

const commands = {
  sections: 'iSj sha256',
  symbols: 'isj',
  functions: 'aflj',
  variables: 'aflj',
  references: 'axlj',
  comments: 'CClj',
  flags: 'flt:json',
  hints: 'ahlj',
  marks: 'Cj',
  globals: 'avglj',
  types: 'tj',
} as const;
export type ComparisonTable = keyof typeof commands;
export const comparisonTables = Object.keys(commands) as [ComparisonTable, ...ComparisonTable[]];

interface NativeTable {
  command: string;
  rows: NativeRow[];
  // how many there are, when they are too many to compare.
  total?: number;
  reason?: string;
}

export interface AnalysisSnapshot {
  tables: Record<ComparisonTable, NativeTable>;
  target?: ComparedTarget;
  // where a raw image is mapped.
  maps?: NativeRow[];
}

const rowLimit = 20000;
const referenceLimit = 100000;
const blockLimit = 8192;
// functions whose bytes differ are read again by instruction. the limit keeps
// the comparison of two unrelated files short.
const bodyLimit = 400;

function record(value: unknown): value is NativeRow {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

const count = (value: number) => value.toLocaleString('en-US');

function limited(command: string, rows: NativeRow[], limit: number): NativeTable {
  if (rows.length <= limit) return { command, rows };
  return { command, rows: [], total: rows.length, reason: count(rows.length) + ' records are more than the limit of ' + count(limit) + '.' };
}

function table(run: Run, command: string, limit = rowLimit, keep: (row: NativeRow) => boolean = () => true): NativeTable {
  try {
    const result: unknown = parseNativeJson(run(command));
    if (!Array.isArray(result) || result.some(value => !record(value))) {
      return { command, rows: [], reason: 'Invalid native record list.' };
    }
    return limited(command, result.filter(keep), limit);
  } catch (error) {
    return { command, rows: [], reason: error instanceof Error ? error.message : 'Native report failed.' };
  }
}

function typeTable(run: Run): NativeTable {
  const types = table(run, commands.types);
  const parts = ['tsj', 'tuj', 'tej', 'ttj'].map(command => table(run, command));
  const reason = [types, ...parts].find(part => part.reason);
  return reason ? { ...types, rows: [], reason: reason.reason } : { ...types, rows: typeRows(types.rows, parts.flatMap(part => part.rows)) };
}

// a function can be split across the file, so only its own blocks are hashed.
function bodyDigest(run: Run, row: NativeRow): string | undefined {
  const digest = (start: bigint, size: bigint) => run('ph sha256 @! ' + size + ' @ 0x' + start.toString(16)).trim();
  const first = addressValue(row.minbound);
  const last = addressValue(row.maxbound);
  if (first == null || last == null) return undefined;
  const size = BigInt(last) - BigInt(first);
  if (size <= 0n) return undefined;
  if (typeof row.realsz === 'number' && BigInt(row.realsz) === size) return digest(BigInt(first), size);
  const blocks = table(run, 'afbj @ ' + requireAddress(row.offset), blockLimit).rows
    .map(block => ({ start: BigInt(requireAddress(block.addr)), size: BigInt(Number(block.size)) }))
    .sort((a, b) => a.start < b.start ? -1 : a.start === b.start ? 0 : 1);
  const parts: typeof blocks = [];
  for (const block of blocks) {
    const previous = parts[parts.length - 1];
    if (previous && previous.start + previous.size === block.start) previous.size += block.size;
    else if (block.size > 0n) parts.push(block);
  }
  return parts.map(part => digest(part.start, part.size)).join(' ') || undefined;
}

// flags that come with a file or a found function. names given by hand stay out of these patterns, or have no space.
const fileFlags: Record<string, RegExp> = {
  strings: /^str\./, relocs: /^reloc\./, sections: /^section\./, segments: /^segment\./, pointers: /^data\./, functions: /^fcn\./,
};
const caseFlag = /^(?:switch|case)\.(?:default\.)?0x[0-9a-f]+(?:\.\d+)?$/;
const markNames: Record<string, string> = { Cd: 'Data', Cs: 'String', Cf: 'Format', Cm: 'Magic', Ch: 'Hidden' };

const noFunctions = 'No analyzed functions.';

export function readTarget(run: Run, raw?: RawTarget): ComparedTarget {
  const info: unknown = hasHeader(run) ? parseNativeJson(run('iIj').trim() || 'null') : null;
  return comparedTarget(run, record(info) ? info : null, raw);
}

export function captureAnalysis(run: Run, raw?: RawTarget): AnalysisSnapshot {
  const header = hasHeader(run);
  const functions = table(run, commands.functions);
  if (!functions.reason && !functions.rows.length) functions.reason = noFunctions;
  const { reason } = functions;
  const variables = reason ? { command: commands.variables, rows: [], reason } : limited(commands.variables, variableRows(functions.rows), referenceLimit);
  functions.rows = functions.rows.map(row => ({ ...row, code: bodyDigest(run, row) }));
  const native = nativeComments(run, Boolean(raw));
  const comments = table(run, commands.comments, rowLimit, ({ name }) => !native(String(name)));
  comments.rows = decodeComments(comments.rows);
  const targets = new Map<string, FlagName[]>();
  const flags = withSpace(run, '*', () => table(run, commands.flags, rowLimit, ({ addr, size, space, name }) => {
    const at = address64(addr);
    if (at && space !== 'sections' && space !== 'segments') {
      const names = targets.get(at) ?? [];
      names.push({ name: String(name), size: Number(size ?? 0) });
      targets.set(at, names);
    }
    return !(space ? fileFlags[String(space)] : caseFlag)?.test(String(name));
  }));
  // names of one address come in any order.
  const placed = flags.rows.map(row => ({ row, at: BigInt(address64(row.addr) ?? 0), name: String(row.name) }));
  flags.rows = placed.sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : a.name < b.name ? -1 : 1).map(({ row }) => row);
  const references = table(run, commands.references, referenceLimit);
  references.rows = references.rows.map(row => ({ ...row, names: targets.get(address64(row.to)!) }));
  if (reason) references.reason ??= reason;
  return {
    target: readTarget(run, raw),
    ...(!header && { maps: table(run, 'omlj').rows }),
    tables: {
      sections: header ? table(run, commands.sections) : { command: commands.sections, rows: [] },
      symbols: header ? table(run, commands.symbols) : { command: commands.symbols, rows: [] },
      functions,
      variables,
      references,
      comments,
      flags,
      hints: table(run, commands.hints, rowLimit, hint => hintParts(hint).length > 0),
      marks: table(run, commands.marks, rowLimit, ({ type }) => String(type) in markNames),
      globals: table(run, commands.globals),
      types: typeTable(run),
    },
  };
}

function cleanName(value: unknown) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 512) : '';
}

export interface Entry {
  name: string;
  address: string | null;
  relative: string | null;
  data: Record<string, string | number | boolean | null>;
}

// rizin builds these names from the address.
const automaticName = /^(?:(fcn|loc|int)\.|(sub\..+_))[0-9a-f]+$/i;
// dbg and sym only tell whether a name came from debug records or from symbols.
const plainName = (name: string) => name.replace(automaticName, '$1$2').replace(/^(?:dbg|sym)\./, '');
// of several functions with one name, rizin gives all but the first their address too.
const givenName = ({ name, address }: Entry) => plainName(address && name.endsWith('_' + address) ? name.slice(0, -address.length - 1) : name);

// the return type before a short name can hold its letters.
const nameIn = (text: string, name: string) => name ? text.lastIndexOf(name, text.indexOf('(')) : -1;

// a missing return type is printed as void once a project is reopened, and only some prototypes end with a semicolon.
function signature(name: string, text: string) {
  const start = nameIn(text, name);
  if (start < 0) return text;
  return (text.slice(0, start) || 'void ') + plainName(name) + text.slice(start + name.length).replace(/;\s*$/, '');
}

type RowTable = Exclude<ComparisonTable, 'references' | 'variables'>;
const fields: Record<RowTable, string[]> = {
  sections: ['size', 'vsize', 'perm', 'type', 'sha256'],
  symbols: ['size', 'type', 'bind', 'is_imported'],
  functions: ['size', 'nbbs', 'edges', 'signature', 'calltype', 'nargs', 'nlocals', 'code'],
  comments: ['name', 'comment'],
  flags: ['size', 'realname'],
  hints: [],
  marks: ['size'],
  globals: ['type', 'size'],
  types: ['kind', 'definition'],
};
const places: Partial<Record<RowTable, string>> = {
  functions: 'offset', comments: 'offset', marks: 'offset', flags: 'addr', hints: 'addr', globals: 'addr',
};

function rowName(key: RowTable, row: NativeRow) {
  if (key === 'comments') return 'Comment';
  if (key === 'hints') return sentence(hintParts(row));
  if (key !== 'marks') return row.name;
  const kind = String(row.type);
  const text = kind === 'Cs' ? decodeMarkedText(String(row.name)) : row.name;
  // rizin puts the flag at the address or the size there.
  return markNames[kind] + (kind === 'Cd' || kind === 'Ch' ? '' : ' ' + text);
}

const positions = ({ maps, tables }: AnalysisSnapshot) => maps ? filePositions(maps) : sectionPositions(tables.sections.rows);

function indexRows(side: AnalysisSnapshot, key: RowTable): Entry[] {
  const relative = positions(side);
  return side.tables[key].rows.map(row => {
    const at = addressValue(row[places[key] ?? 'vaddr']);
    const name = cleanName(rowName(key, row));
    const data: Entry['data'] = {};
    for (const field of fields[key]) {
      const value = row[field];
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') data[field] = value;
    }
    if (typeof data.signature === 'string') data.signature = signature(name, data.signature);
    if (data.realname === name) delete data.realname;
    return { name, address: at == null ? null : requireAddress(at), relative: key === 'sections' ? null : relative(at), data };
  });
}

export type DifferenceStatus = 'added' | 'removed' | 'moved' | 'changed' | 'unchanged';
export interface AnalysisDifference {
  table: ComparisonTable;
  // moved means that nothing but addresses differs.
  status: DifferenceStatus;
  baseline?: Entry;
  current?: Entry;
  matchedBy?: 'name' | 'contents' | 'order' | 'section offset' | 'position' | 'address';
  changes?: string[];
  // set when the bytes of a function differ and nothing else does.
  code?: 'not compared' | 'another processor' | 'addresses' | 'encoding' | 'instructions';
  // others have the same name, so the row was left without a partner. the candidates are on the other side.
  shared?: { count: number; candidates: string[] };
}

function unique(rows: Iterable<Entry>, identity: (row: Entry) => string | null) {
  const map = new Map<string, Entry | null>();
  for (const row of rows) {
    const id = identity(row);
    if (id) map.set(id, map.has(id) ? null : row);
  }
  return map;
}

function byAddress(rows: Entry[]) {
  const at = (row: Entry) => row.address == null ? -1n : BigInt(row.address);
  return rows.filter(row => row.address != null).sort((a, b) => at(a) < at(b) ? -1 : at(a) === at(b) ? 0 : 1);
}

// a prototype repeats the name of its function.
function valueOf(row: Entry, field: string) {
  const value = row.data[field];
  if (field !== 'signature' || typeof value !== 'string') return value;
  const name = plainName(row.name);
  const start = nameIn(value, name);
  return start < 0 ? value : value.slice(0, start) + value.slice(start + name.length);
}

function differences(baseline: Entry[], current: Entry[], key: RowTable, sameCpu: boolean, sameFile: boolean): AnalysisDifference[] {
  const result: AnalysisDifference[] = [];
  const left = new Set(baseline);
  const right = new Set(current);
  const paired = new Map<Entry, string>();
  const pair = (a: Entry, b: Entry, matchedBy: AnalysisDifference['matchedBy']) => {
    left.delete(a);
    right.delete(b);
    paired.set(a, 'pair ' + result.length).set(b, 'pair ' + result.length);
    const changes = fields[key].filter(field => field !== 'code' && valueOf(a, field) !== valueOf(b, field));
    if (givenName(a) !== givenName(b)) changes.unshift('name');
    const sameCode = key !== 'functions' || (a.data.code != null && a.data.code === b.data.code);
    if (changes.length || !sameCode) {
      result.push({ table: key, status: 'changed', baseline: a, current: b, matchedBy,
        ...(changes.length ? { changes } : { code: sameCpu ? 'not compared' : 'another processor' }) });
    } else {
      result.push({ table: key, status: a.address === b.address ? 'unchanged' : 'moved', baseline: a, current: b, matchedBy });
    }
  };
  // rows can share every field, so equal rows pair up in order.
  const matchEqual = (identity: (row: Entry) => string) => {
    const waiting = new Map<string, Entry[]>();
    for (const row of right) {
      const id = identity(row);
      const rows = waiting.get(id);
      if (rows) rows.push(row);
      else waiting.set(id, [row]);
    }
    for (const rows of waiting.values()) rows.reverse();
    for (const row of left) {
      const other = waiting.get(identity(row))?.pop();
      if (other) pair(row, other, 'contents');
    }
  };
  const match = (by: AnalysisDifference['matchedBy'], identity: (row: Entry) => string | null, fits: (a: Entry, b: Entry) => boolean = () => true) => {
    const candidates = unique(right, identity);
    for (const [id, a] of unique(left, identity)) {
      const b = candidates.get(id);
      if (a && b && fits(a, b)) pair(a, b, by);
    }
  };
  const shape = (row: Entry) => JSON.stringify(fields[key].filter(field => field !== 'code').map(field => valueOf(row, field)));
  const named = key !== 'comments' && key !== 'hints' && key !== 'marks';
  const ownName = (row: Entry) => !named || automaticName.test(row.name) ? null : key === 'flags' || key === 'types' ? row.name : givenName(row) || null;

  if (named) match('name', ownName);
  matchEqual(row => JSON.stringify([row.name, row.address, row.data]));
  if (key === 'types') match('contents', row => row.data.kind + ' ' + row.data.definition);
  // several functions of a program can have one name. only their size and blocks tell them apart then, and not a place that another one had before.
  let alone = (_: Entry) => true;
  if (key === 'functions') {
    const code = (row: Entry) => row.data.code == null ? null : String(row.data.code);
    match('contents', row => code(row) && shape(row) + code(row));
    match('contents', row => code(row) && row.address + ' ' + code(row));
    match('contents', code);
    match('name', ownName);
    match('name', row => ownName(row) && ownName(row) + shape(row));
    const names = [left, right].map(rows => new Set([...rows].map(ownName)));
    alone = row => !ownName(row) || !names.every(side => side.has(ownName(row)));
    // a longer function shifts everything after it, so unnamed functions keep
    // their order rather than their position.
    const [a, b] = [byAddress(baseline), byAddress(current)];
    const keys = (rows: Entry[], side: string) => rows.map(row => paired.get(row) ?? (alone(row) ? plainName(row.name) + shape(row) : side + row.address));
    if (sameCpu) for (const [i, j] of align(keys(a, 'old '), keys(b, 'new ')) ?? []) if (left.has(a[i])) pair(a[i], b[j], 'order');
  }
  if (sameCpu) {
    // in another build, something else can have taken the place of what was there.
    const renamed = (a: Entry, b: Entry) => sameFile || !ownName(a) || !ownName(b) || ownName(a) === ownName(b) ||
      (shape(a) === shape(b) && a.data.code === b.data.code);
    if (key !== 'sections') match('section offset', row => alone(row) ? row.relative : null, renamed);
    match('address', row => alone(row) ? row.address : null, renamed);
  }
  if (key === 'symbols' || key === 'comments' || key === 'marks') matchEqual(row => JSON.stringify([row.name, row.data]));
  const leftOver = (status: 'added' | 'removed', row: Entry): AnalysisDifference => {
    const difference: AnalysisDifference = { table: key, status, [status === 'added' ? 'current' : 'baseline']: row };
    if (alone(row)) return difference;
    const [a, b] = [baseline, current].map(rows => rows.filter(other => ownName(other) === ownName(row)));
    const candidates = status === 'added' ? a.filter(other => left.has(other)) : b.filter(other => right.has(other));
    return { ...difference, shared: { count: Math.max(a.length, b.length), candidates: candidates.map(other => other.address!) } };
  };
  for (const row of left) result.push(leftOver('removed', row));
  for (const row of right) result.push(leftOver('added', row));
  return result;
}

interface TableReport {
  table: ComparisonTable;
  counts: [number, number];
  differences?: Partial<Record<DifferenceStatus, number>>;
  // why a side could not be read. its rows are missing from the result.
  baseline?: string;
  current?: string;
}

// the variables of each pair of functions.
function variablePairs(sides: AnalysisSnapshot[], functions: AnalysisDifference[]): VariablePair[] {
  const [left, right] = sides.map(side => {
    const byFunction = new Map<string, Entry[]>();
    for (const row of side.tables.variables.rows) {
      const address = requireAddress(row.function);
      if (!byFunction.has(address)) byFunction.set(address, []);
      byFunction.get(address)!.push({ name: cleanName(row.in) + ': ' + cleanName(row.name), address, relative: null,
        data: { name: String(row.name), kind: String(row.kind), type: String(row.type), place: String(row.place) } });
    }
    return byFunction;
  });
  const frames = sides.map(side => new Map(side.tables.functions.rows.map(row => [requireAddress(row.offset), row.stackframe])));
  return functions.flatMap(({ baseline, current }) => {
    if (!baseline?.address || !current?.address) return [];
    const { code } = baseline.data;
    return [{ baseline: left.get(baseline.address) ?? [], current: right.get(current.address) ?? [],
      sameFrame: (code != null && code === current.data.code) || (baseline.data.size === current.data.size && frames[0].get(baseline.address) === frames[1].get(current.address)) }];
  });
}

export function compareAnalysis(baseline: AnalysisSnapshot, current: AnalysisSnapshot) {
  const rows: AnalysisDifference[] = [];
  const sameCpu = sameProcessor(baseline.target, current.target);
  const sides = [baseline, current].map(side => ({ references: side.tables.references.rows, functions: side.tables.functions.rows,
    pairs: new Map<string, number>(), relative: positions(side) }));
  // a flag with the name of a function is part of the function.
  const functionNames = new Set(sides.flatMap(side => side.functions.map(row => row.name)));
  const sameFile = () => rows.every(row => row.table !== 'sections' || row.status === 'unchanged');
  const reports = comparisonTables.map((key): TableReport => {
    const a = baseline.tables[key];
    const b = current.tables[key];
    const report: TableReport = { table: key, counts: [a.total ?? a.rows.length, b.total ?? b.rows.length] };
    if (a.reason || b.reason) return { ...report, baseline: a.reason, current: b.reason };
    if (key === 'variables') {
      for (const row of compareVariables(variablePairs([baseline, current], rows.filter(({ table }) => table === 'functions')))) rows.push(row);
      return report;
    }
    if (key === 'references') {
      for (const row of compareReferences(sides[0], sides[1], sameFile(), sameCpu)) rows.push(row);
      return report;
    }
    const [left, right] = [baseline, current].map(side => indexRows(side, key).filter(row => key !== 'flags' || !functionNames.has(row.name)));
    const found = differences(left, right, key, sameCpu, sameFile());
    for (const row of found) rows.push(row);
    if (key === 'functions') found.filter(row => row.baseline?.address && row.current?.address).forEach((row, i) => {
      sides[0].pairs.set(row.baseline!.address!, i);
      sides[1].pairs.set(row.current!.address!, i);
    });
    return report;
  });
  return { baseline: baseline.target, current: current.target, reports, rows };
}

// settles functions with other bytes by their instructions and counts what differs.
export function finishComparison(report: ReturnType<typeof compareAnalysis>,
  baseline: (FunctionEvidence | UnreadFunction)[], current: (FunctionEvidence | UnreadFunction)[]) {
  const rows = compareCode(report.rows, baseline, current);
  const counts = new Map(report.reports.map(({ table }) => [table, {} as NonNullable<TableReport['differences']>]));
  for (const { table, status } of rows) {
    const found = counts.get(table)!;
    if (status !== 'unchanged') found[status] = (found[status] ?? 0) + 1;
  }
  return { ...report, rows, reports: report.reports.map(row => ({ ...row, differences: counts.get(row.table) })) };
}

const sideNames = { baseline: 'Baseline', current: 'This project' };

// why a table has no differences to show, when a side could not be read.
export function notCompared(row: Pick<TableReport, 'table' | 'baseline' | 'current'>) {
  const reasons = (['baseline', 'current'] as const).filter(side => row[side]).map(side => sideNames[side] + ': ' + row[side]);
  return reasons.length ? row.table[0].toUpperCase() + row.table.slice(1) + ' were not compared. ' + reasons.join(' ') : '';
}

// what the reader has to know before the rows mean anything: how the two sides differ as a whole, and what was left out.
export function comparisonWarnings(report: ReturnType<typeof finishComparison>, baseline: ComparedSide, current: ComparedSide) {
  const warnings = [...targetWarnings(report.baseline, report.current), ...sideWarnings(baseline, current)];
  const empty = (['baseline', 'current'] as const).filter(side => report.reports.some(row => row[side] === noFunctions));
  if (empty.length) {
    warnings.push((empty.length > 1 ? 'Neither side has' : empty[0] === 'baseline' ? 'The baseline has no' : 'This project has no') + ' analyzed functions. ' +
      (empty[0] === 'baseline' ? 'Choose an analyzed version' : 'Analyze this project') + ' to compare functions, variables and references.');
  }
  // functions, variables and references without functions have the sentence above.
  const known = (reason?: string) => reason === noFunctions ? undefined : reason;
  warnings.push(...report.reports.map(row => notCompared({ ...row, baseline: known(row.baseline), current: known(row.current) })).filter(Boolean));
  // the rows of sections have checksums, which is all that tells about bytes that are no code.
  const [before, now] = [baseline, current].map(({ sha256, changedBlocks }) => sha256 ?? changedBlocks);
  if (before && now && before !== now && !report.rows.some(row => row.table === 'sections' && row.status !== 'unchanged')) {
    warnings.push('The two files differ in bytes that belong to no section. No table lists these bytes.');
  }
  const debug = (row?: Entry) => !!row?.name.startsWith('dbg.');
  for (const [here, there, place] of [['baseline', 'current', 'the baseline'], ['current', 'baseline', 'this project']] as const) {
    const pairs = report.rows.filter(row => row.table === 'functions' && row.status === 'changed' && debug(row[here]) && !debug(row[there]) &&
      row.baseline?.data.code != null && row.baseline.data.code === row.current?.data.code).length;
    if (pairs) {
      warnings.push(count(pairs) + (pairs === 1 ? ' function has' : ' functions have') + ' the same bytes on both sides, but only ' + place +
        ' has debug information for ' + (pairs === 1 ? 'it' : 'them') + '. The type, arguments and variables can differ for that reason alone.');
    }
  }
  const unread = report.rows.filter(needsCode).length;
  if (unread) {
    warnings.push('The code of ' + count(unread) + (unread === 1 ? ' function' : ' functions') + ' was not compared. Only the first ' + bodyLimit +
      ' are read, and only when they have complete instructions. Compare them one by one.');
  }
  return warnings;
}

// one line that never calls two sides equal when something was left out.
export function comparisonSummary(report: ReturnType<typeof finishComparison>) {
  const left = report.reports.filter(row => row.baseline || row.current).map(row => row.table);
  const found = report.reports.flatMap(({ table, differences }) => {
    const total = Object.values(differences ?? {}).reduce((sum, n) => sum + n, 0);
    return total ? [table + ' ' + count(total)] : [];
  });
  return (found.length ? 'Differences and moves: ' + found.join(', ') + '.' : left.length ? 'No differences in what was compared.' : 'No differences.') +
    (left.length ? ' Not compared: ' + left.join(', ') + '.' : '');
}

const needsCode = (row: AnalysisDifference) => row.code === 'not compared' && row.baseline?.address && row.current?.address;

// function starts to read on each side before calling compareCode.
export function unreadCode(rows: AnalysisDifference[]): { baseline: Address[]; current: Address[] } {
  const waiting = rows.filter(needsCode).slice(0, bodyLimit);
  return { baseline: waiting.map(row => row.baseline!.address!), current: waiting.map(row => row.current!.address!) };
}

// the start of each function of the baseline that this project also has, and where it is there.
export const functionPartners = (rows: AnalysisDifference[]) => new Map(rows.flatMap(({ table, baseline, current }): [string, string][] =>
  table === 'functions' && baseline?.address && current?.address ? [[baseline.address, current.address]] : []));

export function compareCode(
  rows: AnalysisDifference[],
  baseline: (FunctionEvidence | UnreadFunction)[],
  current: (FunctionEvidence | UnreadFunction)[],
): AnalysisDifference[] {
  let next = 0;
  const partners = functionPartners(rows);
  return rows.map(row => {
    if (!needsCode(row) || next >= baseline.length) return row;
    const [a, b] = [baseline[next], current[next++]];
    if (!b || 'reason' in a || 'reason' in b) return row;
    const found = new Set(compareFunctionEvidence(a, b, partners).rows.map(item => item.status));
    if (['changed', 'added', 'removed'].some(status => found.has(status as never))) return { ...row, code: 'instructions' };
    if (found.has('address changed')) return { ...row, code: 'addresses' };
    if (found.has('encoding changed')) return { ...row, code: 'encoding' };
    return { ...row, status: 'moved', code: undefined };
  });
}
