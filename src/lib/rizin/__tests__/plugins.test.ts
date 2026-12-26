import { expect, it, onTestFinished } from 'vitest';
import { describe as described, parseRecords, tables, type Table } from '../../../../mcp/src/records';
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
  const { columns, rows } = pluginTable((await session.readRecords('Lcj')).items);
  expect(columns.map(({ title }) => title).slice(0, 4)).toEqual(['Name', 'Version', 'License', 'Command']);
  expect(rows.map(row => row.name)).toEqual(expect.arrayContaining(['dex', 'java']));
});
