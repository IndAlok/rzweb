import { expect, it } from 'vitest';
import { align, compareFunctionEvidence, type FunctionEvidence } from '../../../../mcp/src/functionComparison';
import { typeRows, variableRows } from '../../../../mcp/src/annotationComparison';
import { armLeads } from '../../../../mcp/src/armOperands';
import { comparedTarget, sideLabel, type ComparedTarget } from '../../../../mcp/src/comparedSide';
import { captureAnalysis, compareAnalysis, compareCode, comparisonSummary, comparisonTables, comparisonWarnings, finishComparison, unreadCode,
  type AnalysisSnapshot, type ComparisonTable } from '../../../../mcp/src/semanticComparison';
import { differenceColumns } from '../../../../mcp/src/report';

type Row = Record<string, unknown>;

function snapshot(functions: Row[], { base = 0x1000, code = 'same', ...rows }: { base?: number; code?: string } & Partial<Record<ComparisonTable, Row[]>> = {}): AnalysisSnapshot {
  const sections = [{ name: '.text', vaddr: base, vsize: 0x1000, size: 0x1000, perm: '-r-x', sha256: code }];
  return { tables: Object.fromEntries(comparisonTables.map(table =>
    [table, { command: '', rows: { sections, functions, ...rows }[table] ?? [] }])) as AnalysisSnapshot['tables'] };
}

const fn = (offset: number, code: string, more: Row = {}): Row =>
  ({ offset, name: 'fcn.' + offset.toString(16).padStart(8, '0'), size: 16, nbbs: 1, code, ...more });

const statuses = (baseline: AnalysisSnapshot, current: AnalysisSnapshot, table = 'functions') =>
  compareAnalysis(baseline, current).rows.filter(row => row.table === table).map(row =>
    [row.baseline?.address, row.current?.address, row.status, row.matchedBy].join(' '));

it('finds a longest common subsequence', () => {
  let seed = 7;
  const next = (n: number) => (seed = seed * 48271 % 2147483647) % n;
  const longest = (a: string[], b: string[]): number => !a.length || !b.length ? 0 :
    a[0] === b[0] ? 1 + longest(a.slice(1), b.slice(1)) : Math.max(longest(a.slice(1), b), longest(a, b.slice(1)));
  for (let round = 0; round < 300; round++) {
    const [a, b] = [0, 0].map(() => Array.from({ length: next(8) }, () => 'xyz'[next(3)]));
    const pairs = align(a, b)!;
    expect(pairs).toHaveLength(longest(a, b));
    pairs.forEach(([i, j], n) => {
      expect(a[i]).toBe(b[j]);
      if (n) expect(i > pairs[n - 1][0] && j > pairs[n - 1][1]).toBe(true);
    });
  }
});

it('reports identical analyses as unchanged when names repeat', () => {
  const twice = { name: 'greeting', vaddr: 0x1010, type: 'FUNC' };
  const side = snapshot([fn(0x1000, 'a'), fn(0x1010, 'a')],
    { symbols: [twice, twice, { name: '', vaddr: 0 }, { name: '', vaddr: 0 }], comments: [{ offset: 0x1000, comment: 'x' }] });
  expect(compareAnalysis(side, side).rows.every(row => row.status === 'unchanged')).toBe(true);
  const moved = snapshot([], { symbols: [{ ...twice, vaddr: 0x3010 }, { ...twice, vaddr: 0x3010 }], base: 0x3000 });
  expect(compareAnalysis(snapshot([], { symbols: [twice, twice] }), moved).rows
    .filter(row => row.table === 'symbols').map(row => row.status)).toEqual(['moved', 'moved']);
});

it('never calls a function unchanged when its bytes differ or were not read', () => {
  const before = snapshot([fn(0x1000, 'a', { name: 'sym.one' }), fn(0x1010, 'b', { name: 'sym.two' })]);
  const after = snapshot([fn(0x1000, 'z', { name: 'sym.one' }), { ...fn(0x1010, 'b', { name: 'sym.two' }), code: undefined }]);
  const { rows } = compareAnalysis(before, after);
  expect(rows.filter(row => row.table === 'functions').map(row => [row.status, row.code]))
    .toEqual([['changed', 'not compared'], ['changed', 'not compared']]);
});

it('follows unnamed functions by contents, then by order', () => {
  // the two functions swapped places.
  expect(statuses(snapshot([fn(0x1000, 'a'), fn(0x1010, 'b')]), snapshot([fn(0x1000, 'b'), fn(0x1010, 'a')])).sort())
    .toEqual(['0x1000 0x1010 moved contents', '0x1010 0x1000 moved contents']);
  // a new function shifts the rest, and the last one now calls across it.
  const before = snapshot([fn(0x1000, 'a', { size: 8 }), fn(0x1010, 'b', { nbbs: 3 }), fn(0x1020, 'c', { nbbs: 5 })]);
  const after = snapshot([fn(0x1000, 'a', { size: 8 }), fn(0x1010, 'new', { size: 4 }), fn(0x1020, 'b', { nbbs: 3 }), fn(0x1030, 'd', { nbbs: 5 })]);
  expect(statuses(before, after).sort()).toEqual([
    ' 0x1010 added ', '0x1000 0x1000 unchanged contents', '0x1010 0x1020 moved contents', '0x1020 0x1030 changed order',
  ]);
});

it('names the fields that differ and ignores names built from an address', () => {
  const before = snapshot([fn(0x1000, 'a', { signature: 'fcn.00001000 (int a);' }), fn(0x1010, 'b')]);
  const after = snapshot([fn(0x5000, 'a', { signature: 'void fcn.00005000 (int a);' }), fn(0x5010, 'b', { nargs: 2, size: 20 })], { base: 0x5000 });
  expect(compareAnalysis(before, after).rows.filter(row => row.table === 'functions').map(row => [row.status, row.changes]))
    .toEqual([['moved', undefined], ['changed', ['size', 'nargs']]]);
  const signed = (signature: string) => snapshot([fn(0x1000, 'a', { name: 'sym.f', signature })]);
  expect(statuses(signed('int sym.f (int a);'), signed('int sym.f (int a)'))).toEqual(['0x1000 0x1000 unchanged name']);
  // the return type can hold the letters of a short name.
  const [plain, short] = [snapshot([fn(0x1000, 'a', { signature: 'int fcn.00001000 (int a);' })]), snapshot([fn(0x1000, 'a', { name: 'i', signature: 'int i (int a);' })])];
  expect(compareAnalysis(plain, short).rows.filter(row => row.table === 'functions').map(row => row.changes)).toEqual([['name']]);
});

it('matches a debug build with a release build by name', () => {
  const before = snapshot([fn(0x1000, 'a', { name: 'dbg.main', signature: 'int dbg.main (int a);' })]);
  const after = snapshot([fn(0x1000, 'a', { name: 'main', signature: 'int main (int a);' })]);
  expect(statuses(before, after)).toEqual(['0x1000 0x1000 unchanged name']);
  // the same code, once with its debug information and once with what rizin guessed.
  const guessed = (code: string) => snapshot([fn(0x1000, code, { name: 'sym.main', signature: 'void sym.main (void);', nargs: 0 })]);
  const report = finishComparison(compareAnalysis(snapshot([fn(0x1000, 'a', { name: 'dbg.main', signature: 'int dbg.main (int a);', nargs: 1 })]), guessed('a')), [], []);
  const words = (rows: typeof report.rows) => rows.filter(row => row.table === 'functions').map(differenceColumns.find(({ title }) => title === 'Differences')!.value);
  expect(words(report.rows)).toEqual(['type, arguments (same bytes)']);
  expect(words(compareAnalysis(before, guessed('b')).rows)).toEqual(['type, arguments, bytes']);
  expect(comparisonWarnings(report, { depth: 1 }, { depth: 1 })).toEqual(['1 function has the same bytes on both sides, but only the baseline has debug information for it. '
    + 'The type, arguments and variables can differ for that reason alone.']);
});

const x86: ComparedTarget = { format: 'ELF64', arch: 'x86', bits: 64, endian: 'LE', base: '0x400000' };
const arm: ComparedTarget = { format: 'ELF32', arch: 'arm', bits: 32, endian: 'LE', base: '0x8000000' };

it('pairs code of two processors by name only', () => {
  const side = (target: ComparedTarget, code: string) => ({ ...snapshot([fn(0x1000, code, { name: 'main' }), fn(0x1010, code)], {
    comments: [{ offset: 0x1010, name: code }], flags: [{ name: 'here.' + code, addr: 0x1010, size: 1 }] }), target });
  expect(statuses(side(x86, 'a'), side(x86, 'b'))).toEqual(['0x1000 0x1000 changed name', '0x1010 0x1010 changed order']);
  const report = compareAnalysis(side(x86, 'a'), side(arm, 'b'));
  expect(report.rows.filter(row => row.table !== 'sections').map(row => [row.table, row.status, row.matchedBy, row.code].filter(Boolean).join(' '))).toEqual([
    'functions changed name another processor', 'functions removed', 'functions added', 'comments removed', 'comments added', 'flags removed', 'flags added']);
  // reading the instructions of both would only list everything twice.
  expect(unreadCode(report.rows)).toEqual({ baseline: [], current: [] });
  expect(comparisonWarnings(finishComparison(report, [], []), { depth: 1 }, { depth: 1 })).toEqual([
    'The processors differ. The baseline is for x86, 64-bit, little endian and this project is for arm, 32-bit, little endian. Records are only matched by name and contents, and code is not compared.',
    'The file formats differ. The baseline is ELF64 and this project is ELF32.',
    'The base addresses differ. The baseline starts at 0x400000 and this project starts at 0x8000000. What only moved with its file is listed as moved.',
  ]);
});

it('warns when the sides were read or analyzed in different ways', () => {
  const side = (target: ComparedTarget, functions = [fn(0x1000, 'a')]) => ({ ...snapshot(functions), target });
  const finish = (a: AnalysisSnapshot, b: AnalysisSnapshot) => finishComparison(compareAnalysis(a, b), [], []);
  const warnings = (depths: [number, number], builds: [string?, string?] = [], target = x86) =>
    comparisonWarnings(finish(side(x86), side(target)), { depth: depths[0], savedBy: builds[0] }, { depth: depths[1], savedBy: builds[1] });
  expect(warnings([2, 2], ['one', 'one'])).toEqual([]);
  expect(warnings([1, 2])).toEqual(['The analysis depths differ. The baseline has Basic (aa) and this project has Full (aaa). What only the deeper one finds is listed as a difference.']);
  expect(warnings([0, 3])).toEqual(['The analysis depths differ. The baseline has no analysis and this project has Deep (aaaa). What only the deeper one finds is listed as a difference.']);
  const one = finish(side(x86), side(x86));
  const later = 'This project was edited, moved to another base address or opened with another engine build after its analysis, Full (aaa). What that analysis found is compared. Analyze it again to compare its present state.';
  expect(comparisonWarnings(one, { depth: 2 }, { depth: 0, outdated: 2 })).toEqual([later]);
  expect(comparisonWarnings(one, { depth: 1 }, { depth: 0, outdated: 2 }))
    .toEqual(['The analysis depths differ. The baseline has Basic (aa) and this project has Full (aaa). What only the deeper one finds is listed as a difference.', later]);
  expect(comparisonWarnings(one, { depth: 0, outdated: 0 }, { depth: 2 }))
    .toEqual(['The baseline has functions, but no complete analysis of its present bytes. The functions it has are compared.']);
  expect(warnings([2, 2], ['one', 'two'])).toEqual(['The two sides were saved by different builds of the engine, so some differences can come from the analysis and not from the file.']);

  const settings: Record<string, string> = { 'e asm.arch': 'x86', 'e asm.bits': '64', 'e cfg.bigendian': 'false' };
  const image = { arch: 'x86', bits: 64, bigEndian: false, base: 0x400000 };
  const raw = (more = {}) => comparedTarget(command => settings[command], null, { ...image, ...more });
  expect(sideLabel(raw({ cpu: 'zen', regions: [{ offset: 0, address: 0x400000, size: 16 }, { offset: 16, address: 0x500000, size: 16 }] })))
    .toBe('raw image, x86, zen, 64-bit, little endian, base 0x400000, 2 regions');
  // a file without a known format, opened without a target.
  expect(sideLabel(comparedTarget(command => settings[command], null))).toBe('raw image, x86, 64-bit, little endian, base 0x0');
  expect(warnings([1, 1], [], raw())).toEqual(['The file formats differ. The baseline is ELF64 and this project is a raw image.']);
  const split = raw({ regions: [{ offset: 0, address: 0x400000, size: 16 }] });
  expect(comparisonWarnings(finish(side(raw()), side(split)), { depth: 1 }, { depth: 1 }))
    .toEqual(['The raw images are mapped in different ways, so code can be missing or have moved on one side only.']);

  const empty = side(x86, []);
  empty.tables.functions.reason = 'No analyzed functions.';
  expect(comparisonWarnings(finish(empty, side(x86)), { depth: 0 }, { depth: 2 }).slice(1))
    .toEqual(['The baseline has no analyzed functions. Choose an analyzed version to compare functions, variables and references.']);
  expect(comparisonWarnings(finish(side(x86), empty), { depth: 2 }, { depth: 0 }).slice(1))
    .toEqual(['This project has no analyzed functions. Analyze this project to compare functions, variables and references.']);
  expect(comparisonSummary(finish(side(x86), empty))).toBe('No differences in what was compared. Not compared: functions.');
});

it('says what a comparison left out', () => {
  const one = snapshot([fn(0x1000, 'a')]);
  const same = { depth: 1 };
  const finished = finishComparison(compareAnalysis(one, one), [], []);
  expect([comparisonSummary(finished), comparisonWarnings(finished, same, same)]).toEqual(['No differences.', []]);
  expect(comparisonWarnings(finished, { depth: 1, sha256: 'aa' }, { depth: 1, sha256: 'bb' })).toEqual(['The two files differ in bytes that belong to no section. No table lists these bytes.']);
  expect(comparisonWarnings(finished, { depth: 1, sha256: 'aa' }, { depth: 1, sha256: 'aa' })).toEqual([]);
  // rizin reports one row more than the limit.
  const reports: Record<string, string> = { oblj: '[{}]', iIj: '{}', aflj: JSON.stringify([fn(0x1000, '', { minbound: 0x1000, maxbound: 0x1010, realsz: 16 })]), fslj: '[]' };
  const flags = (count: number) => JSON.stringify(Array.from({ length: count }, (_, i) => ({ name: 'flag' + i, addr: i, size: 1 })));
  const read = (count: number) => captureAnalysis(command => reports[command] ?? (command === 'flt:json' ? flags(count) : command.startsWith('ph ') ? 'digest' : '[]'));
  const report = finishComparison(compareAnalysis(read(20001), read(20001)), [], []);
  expect(report.reports.find(row => row.table === 'flags')).toMatchObject({ counts: [20001, 20001], baseline: '20,001 records are more than the limit of 20,000.' });
  expect(comparisonSummary(report)).toBe('No differences in what was compared. Not compared: flags.');
  expect(comparisonWarnings(report, same, same)).toEqual([
    'Flags were not compared. Baseline: 20,001 records are more than the limit of 20,000. This project: 20,001 records are more than the limit of 20,000.']);
  // the code of some functions stays unread.
  const many = (code: string) => snapshot(Array.from({ length: 402 }, (_, i) => fn(0x1000 + i, code + i, { name: 'sym.f' + i })));
  const partly = compareAnalysis(many('a'), many('b'));
  const code = { address: '0x1000', commands: [], instructions: [], blocks: [] };
  const unread = unreadCode(partly.rows);
  expect(unread.baseline).toHaveLength(400);
  const settled = finishComparison(partly, unread.baseline.map(() => code), unread.current.map(() => code));
  expect(comparisonSummary(settled)).toBe('Differences and moves: functions 402.');
  expect(comparisonWarnings(settled, same, same)).toEqual([
    'The code of 2 functions was not compared. Only the first 400 are read, and only when they have complete instructions. Compare them one by one.']);
});

it('leaves functions that share a name to the reader', () => {
  const helper = (offset: number, code: string, size: number) => fn(offset, code, { name: 'sym.helper', size });
  const pairs = (before: Row[], after: Row[]) => compareAnalysis(snapshot(before), snapshot(after, { code: 'longer' })).rows.filter(row => row.table === 'functions');
  // both changed, and the second one starts where the other ended before.
  const changed = pairs([helper(0x1010, 'a', 16), helper(0x1040, 'b', 32)], [helper(0x1040, 'c', 20), helper(0x1070, 'd', 40)]);
  expect(changed.map(row => [row.status, row.baseline?.address ?? row.current?.address, row.shared])).toEqual([
    ['removed', '0x1010', { count: 2, candidates: ['0x1040', '0x1070'] }], ['removed', '0x1040', { count: 2, candidates: ['0x1040', '0x1070'] }],
    ['added', '0x1040', { count: 2, candidates: ['0x1010', '0x1040'] }], ['added', '0x1070', { count: 2, candidates: ['0x1010', '0x1040'] }],
  ]);
  // one of them is the same, so the other two belong together.
  const known = pairs([helper(0x1010, 'a', 16), helper(0x1040, 'b', 32)], [helper(0x1010, 'c', 20), helper(0x1040, 'b', 32)]);
  expect(known.map(row => [row.status, row.baseline?.address, row.current?.address, row.matchedBy, row.shared]).sort()).toEqual([
    ['changed', '0x1010', '0x1010', 'name', undefined], ['unchanged', '0x1040', '0x1040', 'contents', undefined]]);
  // two signatures were edited, and the code tells which is which.
  const edited = pairs([helper(0x1010, 'a', 16), helper(0x1040, 'b', 16)], [{ ...helper(0x1010, 'a', 16), nargs: 1 }, { ...helper(0x1040, 'b', 16), nargs: 2 }]);
  expect(edited.map(row => [row.status, row.baseline?.address, row.current?.address, row.matchedBy])).toEqual([
    ['changed', '0x1010', '0x1010', 'contents'], ['changed', '0x1040', '0x1040', 'contents']]);
  // one less.
  const fewer = pairs([helper(0x1010, 'a', 16), helper(0x1040, 'b', 32)], [helper(0x1010, 'c', 20)]);
  expect(fewer.map(row => [row.status, row.shared?.count, row.shared?.candidates.length])).toEqual([['removed', 2, 1], ['removed', 2, 1], ['added', 2, 2]]);
});

const variable = (name: string, type: string, stack: number, more: Row = {}) => ({ name, type, arg: false, storage: { type: 'stack', stack }, ...more });

it('compares the variables of each function', () => {
  const rows = (stackvars: Row[], code = 'a', more: Row = {}) => {
    const functions = [fn(0x1000, code, { name: 'main', stackframe: 40, ...more, stackvars, regvars: [{ name: 'n', type: 'int', arg: true, storage: { type: 'reg', reg: 'rdi' } }] })];
    return snapshot(functions, { variables: variableRows(functions) });
  };
  const before = rows([variable('total', 'int', -12), variable('var_10h', 'int64_t', -16), variable('row', 'struct point *', -24)]);
  expect(shown(before, before, 'variables')).toEqual([]);
  expect(compareAnalysis(before, before).reports.find(row => row.table === 'variables')!.counts).toEqual([4, 4]);
  // a new name, a new type and one that is gone.
  expect(shown(before, rows([variable('sum', 'int', -12), variable('var_10h', 'char *', -16)]), 'variables'))
    .toEqual(['changed | main: var_10h | main: var_10h | type', 'changed | main: total | main: sum | name', 'removed | main: row']);
  // other code has another frame. what is named after its place there says nothing.
  const longer = rows([variable('var_18h', 'int64_t', -24), variable('total', 'long', -20), variable('row', 'struct point *', -32), variable('extra', 'int', -12)], 'b', { stackframe: 56, size: 40 });
  expect(shown(before, longer, 'variables')).toEqual([
    'changed | main: total | main: total | type', 'moved | main: row | main: row', 'added | main: extra']);
});

it('compares types by their definition', () => {
  const side = (types: Row[]) => snapshot([], { types: typeRows([
    { type: 'size_t', kind: 'atomic', size: 64 }, ...types.map(({ name, kind }) => ({ type: name, kind }))], types) });
  const point = { name: 'point', kind: 'struct', members: { x: 'int', y: 'int' } };
  const shape = { name: 'shape', kind: 'enum', values: { dot: 3, line: 5 } };
  const unnamed = (n: number, members: object) => [{ name: 'anonymous struct ' + n, kind: 'struct', members }, { name: 'pair', kind: 'typedef', type: 'struct anonymous struct ' + n }];
  const before = side([point, shape, ...unnamed(0, { a: 'int' })]);
  // the number of an unnamed structure is only its place in the list.
  expect(shown(before, side([...unnamed(3, { a: 'int' }), shape, point]), 'types')).toEqual([]);
  const after = side([{ ...point, members: { x: 'int', y: 'long' } }, { ...shape, name: 'form' }, ...unnamed(0, { a: 'char [4]' }), { name: 'extra', kind: 'union', members: { i: 'int' } }]);
  expect(shown(before, after, 'types')).toEqual(['changed | point | point | definition', 'changed | pair | pair | definition', 'changed | shape | form | name', 'added | extra']);
  expect(compareAnalysis(before, after).rows.find(row => row.baseline?.name === 'point')!.current!.data).toEqual({ kind: 'struct', definition: 'x: int, y: long' });
});

it('gives a reason instead of rows when one side has no functions', () => {
  const empty = snapshot([]);
  empty.tables.functions.reason = 'No analyzed functions.';
  const report = compareAnalysis(snapshot([fn(0x1000, 'a')]), empty);
  expect(report.reports.find(row => row.table === 'functions'))
    .toEqual({ table: 'functions', counts: [1, 0], baseline: undefined, current: 'No analyzed functions.' });
  expect(report.rows.some(row => row.table === 'functions')).toBe(false);
});

const shown = (baseline: AnalysisSnapshot, current: AnalysisSnapshot, table: ComparisonTable) =>
  compareAnalysis(baseline, current).rows.filter(row => row.table === table && row.status !== 'unchanged').map(row =>
    [row.status, row.baseline?.name, row.current?.name, row.changes?.join()].filter(Boolean).join(' | '));

it('follows references by the function they start in', () => {
  const main = (at: number) => fn(at, 'a', { name: 'main', minbound: at, maxbound: at + 0x20 });
  const helper = (at: number) => fn(at, 'b', { minbound: at, maxbound: at + 0x10 });
  const side = (at: number, references: [from: number, to: number, type: string, name?: string][], more: object = {}) => snapshot([main(at), helper(at + 0x40)],
    { base: at, references: references.map(([from, to, type, name]) => ({ from: at + from, to: at + to, type, names: name ? [{ name, size: 1 }] : undefined })), ...more });
  const before = side(0x1000, [[4, 0x40, 'CALL'], [8, 0x18, 'CODE'], [12, 0x200, 'DATA', 'str.old'], [0x44, 0x300, 'DATA']]);
  expect(shown(before, before, 'references')).toEqual([]);
  // the same code at another address.
  const moved = side(0x5000, [[4, 0x40, 'CALL'], [8, 0x18, 'CODE'], [12, 0x280, 'DATA', 'str.old'], [0x44, 0x300, 'DATA']]);
  expect(compareAnalysis(before, moved).rows.filter(row => row.table === 'references').map(row => row.status)).toEqual(Array(4).fill('moved'));
  // a word can end in letters that are also hex digits. a name built from the address says nothing.
  const names = (at: number, name: string) => side(0x1000, [[12, at, 'DATA', name]]);
  expect(statuses(names(0x200, 'str.Added'), names(0x280, 'str.Added'), 'references')).toEqual(['0x100c 0x100c moved position']);
  expect(shown(names(0x200, 'data.00001200'), names(0x280, 'data.00001280'), 'references')).toHaveLength(1);
  // another target, another type, one less and one more.
  const edited = side(0x1000, [[4, 0x40, 'CODE'], [12, 0x210, 'DATA', 'str.new'], [16, 0x18, 'CODE'], [0x44, 0x300, 'DATA']]);
  expect(shown(before, edited, 'references')).toEqual([
    'changed | CALL main+0x4 \u2192 fcn.00001040 | CODE main+0x4 \u2192 fcn.00001040 | type',
    'changed | DATA main+0xc \u2192 str.old | DATA main+0xc \u2192 str.new | target',
    'removed | CODE main+0x8 \u2192 main+0x18', 'added | CODE main+0x10 \u2192 main+0x18',
  ]);
  // a call was added to the code, which shifts the rest.
  const longer = side(0x1000, [[4, 0x40, 'CALL'], [8, 0x300, 'CALL', 'sym.new'], [12, 0x1c, 'CODE'], [16, 0x200, 'DATA', 'str.old'], [0x44, 0x300, 'DATA']], { code: 'longer' });
  expect(shown(before, longer, 'references')).toEqual([
    'moved | CODE main+0x8 \u2192 main+0x18 | CODE main+0xc \u2192 main+0x1c', 'moved | DATA main+0xc \u2192 str.old | DATA main+0x10 \u2192 str.old',
    'added | CALL main+0x8 \u2192 sym.new',
  ]);
});

it('knows the target of a reference by its address, whichever of its names comes first', () => {
  type Names = Record<string, number>;
  const side = (at: number, ...targets: [to: number, names: Names][]) => snapshot([fn(at, 'a', { name: 'main', minbound: at, maxbound: at + 0x20 })],
    { base: at, code: String(at), references: targets.map(([to, names], i) => ({ from: at + i * 4, to, type: 'DATA',
      names: Object.entries(names).map(([name, size]) => ({ name, size })) })) });
  const found = (before: Names, ...after: [number, Names][]) =>
    shown(side(0x1000, ...after.map((): [number, Names] => [0x4000, before])), side(0x2000, ...after), 'references').map(row => row.replaceAll('DATA main', ''));
  const before = { used: 4, 'obj.used': 4 };
  expect(found(before, [0x5000, { 'obj.used': 4, used: 4 }])).toEqual(['moved |  \u2192 obj.used |  \u2192 obj.used']);
  expect(found(before, [0x5000, { used: 4, mine: 1 }])).toEqual(['moved |  \u2192 obj.used |  \u2192 mine']);
  // the start of a section is a name that the next variable can have too.
  const first = { 'obj.counter': 4, 'loc.__bss_start': 0 };
  expect(found(first, [0x5000, { 'obj.other': 4, 'loc.__bss_start': 0 }], [0x5010, { 'obj.counter': 4 }], [0x5020, { 'obj.other': 4 }])).toEqual([
    'moved | +0x4 \u2192 obj.counter | +0x4 \u2192 obj.counter', 'changed |  \u2192 obj.counter |  \u2192 obj.other | target',
    'changed | +0x8 \u2192 obj.counter | +0x8 \u2192 obj.other | target',
  ]);
  expect(found(first, [0x5000, { 'loc.__bss_start': 0 }])).toEqual(['moved |  \u2192 obj.counter |  \u2192 loc.__bss_start']);
});

it('names flags, hints, marks and global variables that differ', () => {
  const flag = (name: string, addr: number, more: Row = {}) => ({ name, addr, size: 1, realname: name, ...more });
  const before = snapshot([fn(0x1000, 'a', { name: 'main' })], {
    flags: [flag('main', 0x1000), flag('banner', 0x1100), flag('old', 0x1200)], hints: [{ addr: 0x1004, jump: 0x1010, type: 'jmp' }],
    marks: [{ offset: 0x1100, type: 'Cd', name: '4', size: 4 }, { offset: 0x1180, type: 'Cf', name: 'xx points' }], globals: [{ name: 'counter', addr: '0x1300', type: 'int', size: 4 }],
  });
  const after = snapshot([fn(0x1000, 'a', { name: 'start' })], {
    flags: [flag('start', 0x1000), flag('banner', 0x1108), flag('new', 0x1200)], hints: [{ addr: 0x1004, jump: 0x1018, type: 'jmp' }],
    // rizin names a data mark after the flag at its address.
    marks: [{ offset: 0x1100, type: 'Cd', name: 'text', size: 4 }, { offset: 0x1200, type: 'Cf', name: 'd count' }, { offset: 0x1188, type: 'Cf', name: 'xx points' }],
    globals: [{ name: 'counter', addr: '0x1300', type: 'long', size: 8 }],
  });
  expect(shown(before, after, 'flags')).toEqual(['moved | banner | banner', 'changed | old | new | name']);
  expect(shown(before, after, 'hints')).toEqual(['changed | Jumps to 0x1010 | Jumps to 0x1018 | name']);
  expect(shown(before, after, 'marks')).toEqual(['moved | Format xx points | Format xx points', 'added | Format d count']);
  expect(shown(before, after, 'globals')).toEqual(['changed | counter | counter | type,size']);
  const { reports } = finishComparison(compareAnalysis(before, after), [], []);
  expect(Object.fromEntries(reports.map(row => [row.table, row.differences]))).toEqual({ sections: {}, symbols: {}, functions: { changed: 1 }, variables: {}, references: {},
    comments: {}, flags: { moved: 1, changed: 1 }, hints: { changed: 1 }, marks: { moved: 1, added: 1 }, globals: { changed: 1 }, types: {} });
});

const evidence = (rows: [opcode: string, bytes: string, target?: [role: 'jump' | 'pointer' | 'value', name: string, exact?: boolean]][],
  blocks: Partial<FunctionEvidence['blocks'][number]>[] = []): FunctionEvidence => ({ address: '0x1000', commands: [],
    blocks: blocks.map(block => ({ address: '0x' + (0x1000 + Number(block.offset)).toString(16), offset: '0', size: 1, instructions: 1, ...block })),
    instructions: rows.map(([opcode, bytes, target], index) => ({
      address: '0x' + (0x1000 + index).toString(16), offset: String(index), opcode, bytes,
      shape: target ? opcode.replace(/0x\w+/, '<' + target[0] + '>') : opcode,
      targets: target ? { [target[0]]: { address: opcode.match(/0x\w+/)![0], name: target[1], exact: target[2] ?? true } } : {},
    })) });
const compared = (a: FunctionEvidence, b: FunctionEvidence) => compareFunctionEvidence(a, b).rows.map(row => row.status);

it('separates moved operands from changed instructions', () => {
  const before = evidence([['push rbp', '55'], ['call 0x2000', 'e8aa', ['jump', 'sym.sum']], ['lea rdi, 0x3000', '8d01', ['pointer', '"old"']],
    ['mov rax, 0x4000', 'b801', ['pointer', '.data+0x10', false]], ['ret', 'c3']]);
  const after = evidence([['push rbp', '55'], ['call 0x2010', 'e8bb', ['jump', 'sym.sum']], ['lea rdi, 0x3010', '8d02', ['pointer', '"new"']],
    ['mov rax, 0x4010', 'b802', ['pointer', '.data+0x20', false]], ['ret', 'f3c3']]);
  // two strings differ for certain. two positions in .data may still hold the same object.
  expect(compared(before, after).filter(status => !['added', 'removed'].includes(status)))
    .toEqual(['unchanged', 'moved', 'changed', 'address changed', 'encoding changed']);
  const constant = (value: string, name: string) => evidence([['mov eax, ' + value, value.slice(2), ['value', name, false]]]);
  expect(compared(constant('0x2010', '.rodata+0x10'), constant('0x2010', '.text+0xfc0'))).toEqual(['unchanged']);
});

it('knows a variable by any of its names', () => {
  const read = (...names: string[]) => {
    const code = evidence([['mov eax, [0x4000]', String(names.length), ['pointer', names[0]]]]);
    code.instructions[0].targets.pointer!.names = names.map(name => ({ name, size: 4 }));
    return code;
  };
  expect(compared(read('obj.used'), read('obj.used', 'used', 'mine'))).toEqual(['moved']);
  expect(compared(read('obj.used', 'used'), read('mine', 'used', 'third'))).toEqual(['moved']);
  expect(compared(read('obj.used'), read('obj.other', 'mine'))).toEqual(['changed']);
});

it('keeps branches paired after an insertion', () => {
  const jump = (to: number): ['jump', string] => ['jump', 'function+' + to];
  const before = evidence([['jne 0x1003', '7501', jump(3)], ['inc eax', 'ff'], ['jmp 0x1000', 'eb', jump(0)], ['ret', 'c3']],
    [{ offset: '0', jump: { address: '0x1003', name: 'function+3', exact: true } }, { offset: '1' }, { offset: '3' }]);
  const after = evidence([['jne 0x1004', '7502', jump(4)], ['inc eax', 'ff'], ['or eax, 1', '83'], ['jmp 0x1000', 'ea', jump(0)], ['ret', 'c3']],
    [{ offset: '0', jump: { address: '0x1004', name: 'function+4', exact: true } }, { offset: '1' }, { offset: '4' }]);
  expect(compared(before, after)).toEqual(['moved', 'unchanged', 'added', 'moved', 'unchanged']);
  expect(compareFunctionEvidence(before, after).blocksEqual).toBe(true);
  after.instructions[0].targets.jump!.name = 'function+1';
  after.blocks[0].jump!.name = 'function+1';
  expect(compared(before, after)[0]).toBe('changed');
  expect(compareFunctionEvidence(before, after).blocksEqual).toBe(false);
});

it('names the blocks that differ', () => {
  const place = (offset: number) => ({ address: '0x' + (0x1000 + offset).toString(16), name: 'function+' + offset, exact: true });
  const jump = (to: number): ['jump', string] => ['jump', 'function+' + to];
  const before = evidence([['jne 0x1003', '7501', jump(3)], ['inc eax', 'ff'], ['jmp 0x1000', 'eb', jump(0)], ['ret', 'c3']],
    [{ offset: '0', jump: place(3), fail: place(1) }, { offset: '1', instructions: 2, jump: place(0) }, { offset: '3', cases: { 1: place(0), 2: place(1) } }]);
  const rows = (after: FunctionEvidence) => compareFunctionEvidence(before, after).blocks
    .map(({ status, baseline, current, changes }) => [status, baseline?.offset, current?.offset, changes?.join()].filter(Boolean).join(' '));
  expect(rows(before)).toEqual(['unchanged 0 0', 'unchanged 1 1', 'unchanged 3 3']);
  // a new block in the middle, and one case that leads elsewhere.
  const after = evidence([['jne 0x1005', '7503', jump(5)], ['test eax, eax', '85'], ['je 0x1000', '74', jump(0)], ['inc eax', 'ff'], ['jmp 0x1000', 'ea', jump(0)], ['ret', 'c3']],
    [{ offset: '0', jump: place(5), fail: place(3) }, { offset: '1', instructions: 2, jump: place(0) }, { offset: '3', instructions: 2, jump: place(0) },
      { offset: '5', cases: { 1: place(0), 2: place(5) } }]);
  expect(rows(after)).toEqual(['unchanged 0 0', 'added 1', 'moved 1 3', 'changed 3 5 cases']);
  // the function ends after its first block.
  const cut = evidence([['jne 0x1003', '7501', ['jump', '0x1003', false]]], [{ offset: '0' }]);
  expect(rows(cut)).toEqual(['changed 0 0 jump,fail', 'removed 1', 'removed 3']);
  expect(compareFunctionEvidence(before, cut).blocksEqual).toBe(false);
});

it('settles differing bytes by instruction', () => {
  const before = snapshot([fn(0x1000, 'a', { name: 'sym.a' }), fn(0x1010, 'b', { name: 'sym.b' }), fn(0x1020, 'c', { name: 'sym.c' })]);
  const after = snapshot([fn(0x1000, 'x', { name: 'sym.a' }), fn(0x1010, 'y', { name: 'sym.b' }), fn(0x1020, 'z', { name: 'sym.c' })]);
  const { rows } = compareAnalysis(before, after);
  expect(unreadCode(rows)).toEqual({ baseline: ['0x1000', '0x1010', '0x1020'], current: ['0x1000', '0x1010', '0x1020'] });
  const call = (bytes: string, name = 'sym.sum') => evidence([['call 0x2000', bytes, ['jump', name]]]);
  const settled = compareCode(rows, [call('01'), call('01'), call('01')], [call('02'), call('02', 'sym.other'), { address: '0x1020', reason: 'no' }]);
  expect(settled.map(row => [row.status, row.code])).toEqual([['unchanged', undefined], ['moved', undefined], ['changed', 'instructions'], ['changed', 'not compared']]);
});

it('follows the addresses that arm code builds in more than one instruction', () => {
  const read = (bits: number, ...code: string[]) => {
    const ops = code.map((opcode, i) => ({ offset: 0x1000 + i * 4, opcode }));
    const leads = armLeads(ops, bits, () => null, address => address === '0x80000dc');
    return ops.map(op => [leads.get(op)?.shape, leads.get(op)?.address].filter(Boolean).join(' at '));
  };
  expect(read(32, 'movw r0, 0xdc', 'movt r0, 0x800', 'ldr r0, [r0]', 'movw r1, 0x5678', 'movt r1, 0x1234')).toEqual(
    ['movw r0, <pointer> at 0x80000dc', 'movt r0, <pointer> at 0x80000dc', '', '', '']);
  // a call or another value ends what a register held.
  expect(read(32, 'movw r0, 0xdc', 'bl 0x2000', 'movt r0, 0x800')).toEqual(['', '', '']);
  expect(read(64, 'adrp x8, 0x2000', 'ldr w0, [x8, 0x10]', 'str w0, [x8]', 'mov x8, x0', 'ldr w0, [x8, 0x18]')).toEqual(
    ['adrp x8, <pointer> at 0x2010', 'ldr w0, [x8, <pointer>] at 0x2010', 'str w0, [x8, <pointer>] at 0x2000', '', '']);
});
