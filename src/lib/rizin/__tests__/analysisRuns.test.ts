import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { readRecord, writeRecord } from '../../../../mcp/src/analysisRecord';
import { passIds, planSteps, type AnalysisPlan } from '../../../../mcp/src/passes';
import { analysisKey } from '../../../../mcp/src/stages';
import { createContext, getContext, listRevisionMeta, readLog } from '../contextStore';
import { parseNativeJson } from '../nativeJson';
import { readProject } from '../projectBundle';
import type { RizinInstanceConfig } from '../rizinProtocol';
import { fixture, fixtures, later, parity, reference, startSession, withEngine } from './engine';

async function open(name: string, config: RizinInstanceConfig = {}) {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name, data: fixture(name) }, { enableCache: false, deferAnalysis: true, ...config });
  const starts = async () => (await session.executeCommand('aflq')).match(/^0x\w+/gm)!.map(at => '0x' + BigInt(at).toString(16));
  const analyze = async (plan?: AnalysisPlan) => {
    const job = (await session.startAnalysisJob(plan))!;
    expect(job).toMatchObject({ status: 'idle', phase: 'idle' });
    return job.message;
  };
  return { session, starts, analyze };
}

it('plans what is missing, and a pass brings what it needs', () => {
  const run = { at: 1, milliseconds: 5, functions: 2, references: 3, coverage: null };
  const cases: [plan: AnalysisPlan, reached: number, runs: Parameters<typeof planSteps>[2], steps: string][] = [
    [{}, 0, {}, 'aa aaa'], [{ depth: 3 }, 1, {}, 'aaa aaaa'], [{ depth: 1 }, 2, {}, ''], [{ depth: 2, again: true }, 3, {}, 'aa aaa'],
    [{ passes: ['aanr', 'aan'] }, 0, {}, 'aa aar aan aanr'], [{ passes: ['aan'] }, 1, { aar: run }, 'aan'], [{ passes: ['aan'] }, 2, {}, 'aan'],
    [{ passes: ['aac'] }, 0, { aa: run }, 'aac'], [{ range: { from: '0x1', to: '0x2' } }, 0, {}, 'aac aap aar'],
  ];
  for (const [plan, reached, runs, steps] of cases) expect(planSteps(plan, reached, runs, 2).join(' ')).toBe(steps);
});

it('keeps its record behind the project text and refuses a damaged one', () => {
  const text = (value: string) => new TextEncoder().encode('; rizin project\n/core\nraw=x\n' + value);
  const plain = text('');
  expect(readRecord(plain)).toEqual({ removed: [], runs: {}, files: [] });
  expect(writeRecord(plain, { removed: [], runs: {}, files: [] })).toBe(plain);
  const record = { removed: ['0x401028'], runs: { aa: { at: 1, milliseconds: 5, functions: 2, references: 3, coverage: null } }, files: [] };
  expect(readRecord(writeRecord(plain, record))).toEqual(record);
  // a pass of a newer version is not in the list, and the rest still counts.
  expect(readRecord(text('/rzweb\nanalysis={"removed":["0x10"],"runs":{"newer":{"functions":1}}}\n'))).toEqual({ removed: ['0x10'], runs: {}, files: [] });
  for (const damaged of ['', '{', '{}', '{"removed":["x"],"runs":{}}', '{"removed":[],"runs":{"aa":{"at":1}}}'])
    expect(() => readRecord(text('/rzweb\nanalysis=' + damaged + '\n'))).toThrow('The analysis record of this project is damaged.');
});

const reports = ['aflj', 'axlj', 'afbj @@F'];

// the c++ sample comes from programs.py.
const cpp = existsSync(resolve(fixtures ?? '', 'classes')) ? ['classes'] : [];

parity.for(['stripped', 'optimized', ...cpp])('runs each pass of %s as natively', async name => {
  const { session, analyze } = await open(name);
  const outputs = reference(resolve(fixtures!, name), ['aa', ...passIds.flatMap(id => [id, ...reports])]).slice(1);
  for (const [i, id] of passIds.entries()) {
    const message = await analyze({ passes: [id] });
    expect(message).toContain(i ? `Finished ${id}.` : 'Finished aa, aac.');
    const native = outputs.slice(i * (reports.length + 1) + 1, (i + 1) * (reports.length + 1));
    for (const [j, report] of reports.entries()) expect([id, report, await session.executeCommand(report)]).toEqual([id, report, native[j] + '\n']);
  }
  expect(session.snapshot()).toMatchObject({ analysisState: 'partial', analyzed: { depth: 1 } });
});

parity.for(['stripped', 'libexample.so', 'high.elf', 'i386.o'])('tells how much of the code of %s is in functions', async name => {
  const { analyze } = await open(name);
  const [, inside, maps] = reference(resolve(fixtures!, name), ['aa', 'afl+', 'omlj']);
  const code = (parseNativeJson(maps) as { from: string; to: string; perm: string }[]).filter(map => map.perm.includes('x'))
    .reduce((sum, map) => sum + Number(BigInt(map.to) - BigInt(map.from)), 0);
  // the only function of this file fills its section.
  if (name === 'high.elf') expect(Number(inside)).toBe(code);
  expect(await analyze({ depth: 1 })).toContain(` ${Math.floor(100 * Number(inside) / code)}% of the code in functions.`);
});

withEngine('runs the passes that another one needs first and says so', async () => {
  const { session, analyze } = await open('stripped');
  expect(await analyze({ passes: ['aan'] })).toContain('Finished aa, aar, aan. 6 functions, ');
  expect(Object.keys(session.snapshot().analyzed.runs)).toEqual(['aa', 'aar', 'aan']);
  expect(await analyze({ passes: ['avrr', 'aan'] })).toContain('Finished aan, avrr. ');
  await expect(session.startAnalysisJob({ passes: [] })).rejects.toThrow('Choose at least one pass.');
  await expect(session.startAnalysisJob({ depth: 4 })).rejects.toThrow('Invalid analysis depth.');
});

parity('searches a range only and leaves its settings alone', async () => {
  const { session, starts, analyze } = await open('stripped');
  await analyze({ depth: 1 });
  const found = await starts();
  const settings = ['analysis', 'search'].flatMap(name => ['in', 'from', 'to'].map(key => `e ${name}.${key}`)).join(';') + ';b';
  const before = await session.executeCommand(settings);
  const range = { from: '0x1139', to: '0x1165' };
  // one function starts in the range, the next one right behind it.
  expect(await analyze({ passes: ['aap'], range })).toContain('Finished aap. 7 functions (1 more)');
  expect((await starts()).filter(at => !found.includes(at))).toEqual(['0x1139']);
  await analyze({ range: { from: '0x1165', to: '0x1174' } });
  expect((await starts()).filter(at => !found.includes(at))).toEqual(['0x1139', '0x1165', '0x1170']);
  expect(await session.executeCommand(settings)).toBe(before);
  expect(session.snapshot().analyzed).toMatchObject({ depth: 1, runs: { aa: { functions: 6 } } });
  expect(Object.keys(session.snapshot().analyzed.runs)).toEqual(['aa']);
  const refs = async () => parseNativeJson(await session.executeCommand('axlj')) as { from: number; to: number }[];
  const native = parseNativeJson(reference(resolve(fixtures!, 'stripped'), ['aa', 'aar', 'axlj'])[2]) as { from: number; to: number }[];
  const inside = ({ from }: { from: number }) => from >= 0x1165 && from < 0x1174;
  expect((await refs()).filter(inside)).toEqual(native.filter(inside));

  for (const [plan, message] of [
    [{ range: { from: '0x1139', to: '0x1139' } }, 'The range must end after its start.'],
    [{ range: { from: '0x1139', to: '0x9000' } }, 'The range must fit inside executable mappings.'],
    [{ range, passes: ['aac', 'aaft'] }, 'aaft cannot be limited to a range.'],
  ] as [AnalysisPlan, string][]) await expect(session.startAnalysisJob(plan)).rejects.toThrow(message);
});

withEngine('keeps removed functions away until they are created again', async () => {
  const { id } = await createContext({ name: 'stripped', data: fixture('stripped') });
  const first = await open('stripped', { contextId: id });
  await first.analyze({ depth: 1 });
  await first.session.editFunction('0x1080', { kind: 'remove' });
  await first.session.executeCommand('af- @ 0x10f0');
  expect(await first.analyze({ depth: 3 })).toContain('2 functions that you removed were found again and removed.');
  expect(await first.starts()).toEqual(['0x1030', '0x1040', '0x1050', '0x1130', '0x1139', '0x1165', '0x1170']);
  await first.session.close();

  const { session, starts, analyze } = await open('stripped', { contextId: id, analysisDepth: 3 });
  expect(session.snapshot().analysisState).toBe('complete');
  expect(await analyze({ depth: 3, again: true })).toContain('2 functions that you removed were found again and removed.');
  expect(await starts()).not.toContain('0x1080');
  await session.editFunction('0x1080', { kind: 'create', name: 'main' });
  expect(await analyze({ depth: 3, again: true })).toContain('A function that you removed was found again and removed.');
  expect(await starts()).toContain('0x1080');
  expect(session.listFunctions({ query: 'main' }).items.map(fn => fn.name)).toEqual(['main']);
  // removing all of them starts over.
  await session.executeCommand('af-*');
  expect(await analyze({ depth: 1, again: true })).not.toContain('removed');
  expect(await starts()).toContain('0x10f0');
});

withEngine('every project keeps the depth that was chosen for it', async () => {
  const name = 'stripped';
  const state = ({ session }: Awaited<ReturnType<typeof open>>) => {
    const { analysisState, analyzed: { depth, wanted } } = session.snapshot();
    return [analysisState, depth, wanted];
  };
  const quick = await createContext({ name, data: fixture(name), analysisDepth: 1 });
  const first = await open(name, { contextId: quick.id });
  expect(state(first)).toEqual(['new', 0, 1]);
  await first.analyze();
  expect(state(first)).toEqual(['complete', 1, 1]);
  await first.session.close();

  const none = await createContext({ name, data: fixture(name), analysisDepth: 0 });
  let other = await open(name, { contextId: none.id });
  expect(state(other)).toEqual(['new', 0, 0]);
  await other.session.close();
  other = await open(name, { contextId: none.id });
  expect(state(other)).toEqual(['new', 0, 0]);
  await other.session.editAnnotation({ kind: 'comment', address: '0x1080', value: 'start' });
  await other.session.close();
  // nothing is missing from a project that wants no analysis.
  other = await open(name, { contextId: none.id });
  expect(state(other)).toEqual(['complete', 0, 0]);
  await other.analyze({ depth: 3 });
  await other.session.close();
  other = await open(name, { contextId: none.id });
  expect(state(other)).toEqual(['complete', 3, 3]);
  await other.session.close();

  expect((await getContext(quick.id))!.analysisDepth).toBe(1);
  const again = await open(name, { contextId: quick.id });
  expect(state(again)).toEqual(['complete', 1, 1]);
});

withEngine('a file without functions is complete after its analysis and stays so', async () => {
  const file = { name: 'erased', data: new Uint8Array(64).fill(255) };
  const { id } = await createContext({ ...file, analysisDepth: 2 });
  for (const before of ['new', 'complete']) {
    const session = await startSession();
    onTestFinished(() => session.close());
    await session.open(file, { contextId: id, deferAnalysis: true });
    expect(session.snapshot().analysisState).toBe(before);
    expect(await session.startAnalysisJob()).toMatchObject({ status: 'idle', phase: 'idle' });
    expect(session.listFunctions().total).toBe(0);
    expect(session.snapshot().analysisState).toBe('complete');
    await session.close();
  }
  expect((await listRevisionMeta(id)).filter(revision => revision.reason === 'analysis')).toHaveLength(1);
});

withEngine('marks a finished analysis as the local server does', async () => {
  // the page starts its engine with settings for the output.
  const { session, analyze } = await open('stripped', { analysisDepth: 1, extraArgs: ['-e', 'scr.color=0'] });
  await analyze();
  const { metadata } = (await readProject(await session.exportProject()))!;
  expect(metadata!.analysisKey).toBe(await analysisKey(metadata!.runtimeKey));
});

withEngine('goes deeper and runs again on a finished project', async () => {
  const { id } = await createContext({ name: 'stripped', data: fixture('stripped') });
  const { session, starts, analyze } = await open('stripped', { contextId: id, analysisDepth: 1 });
  expect(await analyze()).toMatch(new RegExp(`^Analysis complete\\. 6 functions, ${later ? 19 : 17} references, \\d+% of the code in functions\\. Took `));
  await session.editAnnotation({ kind: 'function', address: '0x1080', value: 'start_here' });
  expect(await analyze({ depth: 3 })).toMatch(later ? /^Analysis complete\. 9 functions \(3 more\), 30 references \(11 more\), /
    : /^Analysis complete\. 9 functions \(3 more\), 31 references \(14 more\), /);
  expect(session.snapshot()).toMatchObject({ analysisState: 'complete', analyzed: { depth: 3, wanted: 3 } });
  const last = (await readLog(id))!.at(-1)!.text;
  expect(last).toMatch(new RegExp(`^Analysis: aaa, aaaa\\. 9 functions, ${later ? 30 : 31} references, \\d+% of the code in functions\\. Took `));
  expect((await listRevisionMeta(id))[0].change).toBe(last);
  const found = await starts();
  // nothing is left to do, so only an explicit repeat runs the stages.
  expect(await analyze()).toBe('Analysis complete.');
  expect(await analyze({ depth: 2, again: true })).toMatch(new RegExp(`^Analysis complete\\. 9 functions, ${later ? 30 : 31} references, `));
  expect((await readLog(id))!.at(-1)!.text).toContain('Analysis: aa, aaa. ');
  expect(await starts()).toEqual(found);
  expect(session.listFunctions({ query: 'start_here' }).total).toBe(1);
  expect(session.snapshot().analyzed).toMatchObject({ depth: 3, runs: { aaaa: { functions: 9 } } });
});
