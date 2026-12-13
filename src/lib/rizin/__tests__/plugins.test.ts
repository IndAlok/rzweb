import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { describe as described, parseRecords, tables, type Table } from '../../../../mcp/src/records';
import { parseManifest } from '../../../../mcp/src/runtimeManifest';
import { recordGroups } from '../../../components/views/recordTypes';
import { pluginTable } from '../../../components/views/infoFacts';
import { goProgram } from '../../../../scripts/go-program.mjs';
import { fixture, startSession, withEngine } from './engine';

it('gives the lists of plugins one shape', () => {
  expect(parseRecords('LDj', '[{"language":"rust","license":"LGPL3"}]')).toEqual([{ name: 'rust', license: 'LGPL3' }]);
  expect(parseRecords('Lpj', '[{"name":"arm.pseudo","desc":"ARM pseudo syntax"}]')).toEqual([{ name: 'arm.pseudo', description: 'ARM pseudo syntax' }]);
  const [arm] = parseRecords('Laj', '["arm":{"bits":"16 32 ","license":"BSD","description":"ARM"}]');
  expect(arm).toEqual({ name: 'arm', bits: '16 32', license: 'BSD', description: 'ARM' });
  expect(described(arm, 'Laj')).toMatchObject({ name: 'arm', detail: 'ARM', address: null });
});

const linked = process.env.RZWEB_WASM_DIR ? parseManifest(readFileSync(resolve(process.env.RZWEB_WASM_DIR, 'manifest.json'), 'utf8')).plugins ?? [] : [];

withEngine('lists every plugin of the engine, and the command of each that has some', async () => {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'tiny', data: fixture('tiny') }, { deferAnalysis: true, enableCache: false });
  const lists = recordGroups.find(([name]) => name === 'Plugins')![1];
  for (const table of lists as Table[]) {
    const { items } = await session.readRecords(table);
    expect(items.length, tables[table]).toBeGreaterThan(0);
    for (const row of items as { name: string; commands?: string }[]) {
      expect(row.name, tables[table]).toBeTruthy();
      if (table === 'Lcj') expect(row.commands && Object.keys(session.getCommandCatalog()).filter(command => command.startsWith(row.commands!)).length, row.name).toBeTruthy();
    }
  }
  const [core, ...others] = await Promise.all((['Lcj', 'Laj', 'Lij'] as const).map(async table => (await session.readRecords(table)).items));
  const { columns, rows } = pluginTable(core, linked, others.flat());
  expect(columns.map(({ title }) => title).slice(0, 4)).toEqual(['Name', 'Version', 'License', 'Command']);
  expect(rows.map(row => row.name)).toEqual(expect.arrayContaining(['dex', 'java', ...linked.map(({ name }) => name)]));
  for (const name of ['rz-svd', 'rz_yara']) expect(rows.map(row => row.name)).not.toContain(name);
  for (const { name, commit, license } of linked) expect(rows.find(row => row.name === name)).toMatchObject({ license, description: expect.stringMatching(/./), version: expect.stringMatching(new RegExp(`^(${commit.slice(0, 8)}|\\d+\\.)`)) });
});

withEngine.for([['ghidra', 'pdg'], ['retdec', 'pdz']] as const)('shows what %s writes, with the addresses of its own list', async ([name, command], { skip }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'tiny', data: fixture('tiny') }, { enableCache: false });
  skip(!(command + 'j' in session.getCommandCatalog()), `this engine has no ${name}`);
  const [{ offset }] = JSON.parse(await session.executeCommand('afij @ main')) as { offset: number }[];
  const address = '0x' + offset.toString(16);
  const { code, addresses, engine } = await session.getDecompilation(address, command);
  expect(engine).toBe(command);
  await session.executeCommand('e scr.color=0');
  const listed = (await session.executeCommand(`${command}o @ ${address}`)).trimEnd().split('\n').map(line => /^ *(0x[0-9a-f]+)? *\|(.*)$/.exec(line)!);
  if (!listed.at(-1)![2]) listed.pop();
  expect(code.split('\n')).toEqual(listed.map(([, , text]) => text));
  expect(addresses).toEqual(listed.map(([, at]) => at ? '0x' + BigInt(at).toString(16) : null));
});

withEngine('a pass names the functions and types of a go program, and refuses another one', async ({ skip }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  const config = { enableCache: false, deferAnalysis: true };
  await session.open({ name: 'go', data: goProgram(['main.main', 'main.(*point).area'], [['point', 8, [['x', 'int32', 0], ['y', 'int32', 4]]]]) }, config);
  skip(!('goresym' in session.getCommandCatalog()), 'this engine has no goresym');
  const job = await session.startAnalysisJob({ passes: ['goresym'] });
  expect(job).toMatchObject({ status: 'idle', phase: 'idle', message: expect.stringMatching(/^Finished aa, goresym\. 2 functions,/) });
  expect(await session.executeCommand('afl~[3]')).toBe('sym.go.main.main\nsym.go.main.__point_.area\n');
  expect(await session.executeCommand('e scr.color=0;tsc main_point')).toContain('int32_t y;');
  expect(session.snapshot().analyzed.runs.goresym).toMatchObject({ functions: 2 });

  await session.open({ name: 'tiny', data: fixture('tiny') }, config);
  expect(await session.startAnalysisJob({ passes: ['goresym'] })).toMatchObject({ status: 'failed',
    message: 'goresym failed: This file has no function table of Go. The pass works only on programs written in Go. The results of aa were kept.' });
  expect((await session.executeCommandDetailed('goresym')).advice).toContain('written in Go');

  await session.open({ name: 'tiny', data: fixture('tiny'), options: { line: '-n' } }, config);
  const without = 'The file is open without a format, so there is no program to read. Open it again without -n or -nn.';
  expect(await session.startAnalysisJob({ passes: ['goresym'] })).toMatchObject({ status: 'failed', message: `goresym failed: ${without} The results of aa were kept.` });
  for (const command of ['goresym', 'pdz']) expect((await session.executeCommandDetailed(command)).advice, command).toBe(without);
});

withEngine('keystone assembles for a processor that rizin itself only reads', async ({ skip }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'ppc.o', data: fixture('ppc.o') }, { enableCache: false, deferAnalysis: true });
  skip(!(await session.executeCommand('La')).includes('ppc.ks'), 'this engine has no keystone');
  expect(await session.executeCommand('pa addi r3, r3, 1')).toBe('38630001\n');
  expect(session.calculate('addi r3, r3, 1', undefined, '0x0')).toMatchObject({ bytes: '38630001' });
});

withEngine('the names and texts that an analysis finds in a go program are in every list', async () => {
  const session = await startSession();
  onTestFinished(() => session.close());
  for (const analyze of [() => session.startAnalysisJob({ depth: 2 }), () => session.executeCommandDetailed('aalg')]) {
    await session.open({ name: 'go', data: goProgram(['main.main', 'main.(*point).area']) }, { enableCache: false, deferAnalysis: true });
    const lists = () => (session as unknown as { analysisData: { exports: object[]; strings: object[] } }).analysisData;
    expect(lists().exports).toHaveLength(0);
    await analyze();
    expect(lists().exports).toHaveLength((await session.readRecords('iEj')).items.length);
    expect(lists().exports.length).toBeGreaterThan(1);
    expect(lists().strings).toHaveLength((await session.readRecords('izzj')).items.length);
  }
});
