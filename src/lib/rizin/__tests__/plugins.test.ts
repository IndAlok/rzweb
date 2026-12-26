import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { describe as described, parseRecords, tables, type Table } from '../../../../mcp/src/records';
import { parseManifest } from '../../../../mcp/src/runtimeManifest';
import { recordGroups } from '../../../components/views/recordTypes';
import { pluginTable } from '../../../components/views/infoFacts';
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
  expect(rows.map(row => row.name)).not.toContain('rz-svd');
  for (const { name, commit, license } of linked) expect(rows.find(row => row.name === name)).toMatchObject({ license, description: expect.stringMatching(/./), version: expect.stringMatching(new RegExp(`^(${commit.slice(0, 8)}|\\d+\\.)`)) });
});

withEngine('shows what ghidra writes, with the addresses of its own list', async ({ skip }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'tiny', data: fixture('tiny') }, { enableCache: false });
  if (!('pdgj' in session.getCommandCatalog())) skip();
  const [{ offset }] = JSON.parse(await session.executeCommand('afij @ main')) as { offset: number }[];
  const address = '0x' + offset.toString(16);
  const { code, addresses, engine } = await session.getDecompilation(address, 'pdg');
  expect(engine).toBe('pdg');
  await session.executeCommand('e scr.color=0');
  const listed = (await session.executeCommand('pdgo @ ' + address)).trimEnd().split('\n').map(line => /^ *(0x[0-9a-f]+)? *\|(.*)$/.exec(line)!);
  expect(code.split('\n')).toEqual(listed.map(([, , text]) => text));
  expect(addresses).toEqual(listed.map(([, at]) => at ? '0x' + BigInt(at).toString(16) : null));
});
