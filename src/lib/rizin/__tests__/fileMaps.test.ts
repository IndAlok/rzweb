import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { checkMaps, mapChanges, readMaps } from '../../../../mcp/src/fileMaps';
import { mostRegions, type RawTarget } from '../../../../mcp/src/target';
import { createContext, forkContext, getContext, getRevision, listRevisionMeta } from '../contextStore';
import { readProject } from '../projectBundle';
import { fixture, parity, reference, startSession, withEngine } from './engine';

const data = Uint8Array.from({ length: 256 }, (_, i) => i);
const target: RawTarget = { arch: 'x86', bits: 64, bigEndian: false, base: 0x1000, regions: [
  { offset: 0, address: 0x1000, size: 0x40 }, { offset: 0x40, address: 0x9000, size: 0x40 }, { offset: 0x80, address: 0x9000, size: 0x40, overlay: true },
] };
const reports = ['omlj', 'p8 4 @ 0x9000', 'p8 4 @ 0x1000'];

async function open(contextId: string) {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'banks.bin', data, target }, { contextId, enableCache: false, deferAnalysis: true });
  // the numbers of the maps count up in one session.
  const read = async () => {
    const answers = [];
    for (const report of reports) answers.push((await session.executeCommand(report)).trim().replace(/"map":\d+,/g, ''));
    return answers;
  };
  return { session, read };
}

parity('switches between memory banks at one address like native, through saving, copies, exports and going back', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'rzweb-banks-'));
  onTestFinished(() => rmSync(folder, { recursive: true }));
  writeFileSync(join(folder, 'banks.bin'), data);
  const output = reference(join(folder, 'banks.bin'), ['omr 1 0x40;om 3 0x9000 0x40 0x40 r-x;om 3 0x9000 0x40 0x80 r-x', ...reports, 'omp 2', ...reports],
    ['-n', '-a', 'x86', '-b', '64', '-m', '0x1000']).map(text => text.replace(/"map":\d+,/g, ''));
  const [second, first] = [output.slice(1, 4), output.slice(5)];
  expect([second[1], first[1]]).toEqual(['80818283', '40414243']);

  const { id } = await createContext({ name: 'banks.bin', data, target });
  let { session, read } = await open(id);
  expect(await read()).toEqual(second);
  expect(await session.checkpoint()).toBe(true);
  const [, bank] = await session.fileMaps();
  expect((await session.fileMaps({ kind: 'show', id: bank.id })).map(({ offset }) => offset)).toEqual([0, 0x80, 0x40]);
  expect(await read()).toEqual(first);
  const bundle = await readProject(await session.exportProject());
  await session.close();

  ({ session, read } = await open(id));
  expect(await read()).toEqual(first);
  const revisions = await listRevisionMeta(id);
  expect(revisions[0].change).toBe('File range 0x40 to 0x80 put on top at 0x9000');
  await session.close();
  const copy = await forkContext(id);
  ({ session, read } = await open(copy!.id));
  expect(await read()).toEqual(first);
  await session.close();
  ({ session, read } = await open(id));
  const before = (await listRevisionMeta(id)).find(({ change }) => !change)!;
  await session.importProject((await getRevision(before.id))!.rzdb, before.id);
  expect(await read()).toEqual(second);
  await session.close();

  const imported = await createContext({ name: 'banks.bin', data, target: bundle!.metadata!.target, rzdb: bundle!.rzdb });
  ({ session, read } = await open(imported.id));
  expect(await read()).toEqual(first);
  expect((await getContext(imported.id))!.target).toEqual(target);
});

it('a project can hold the changes of a mapping with the most regions', () => {
  const rows = Array.from({ length: mostRegions }, (_, i) => ({ map: i + 1, fd: 3, delta: i * 16, from: 0x1000 * (i + 1), to: 0x1000 * (i + 1) + 16, perm: 'r-x', name: '' }));
  const added = [0x10, 0x20].map((from, i) => ({ ...rows[0], map: rows.length + 1 + i, from, to: from + 16 }));
  const now = [...rows.slice().reverse(), ...added];
  const list = (maps: typeof rows) => (command: string) => command === 'olj' ? '[{"fd":3}]' : JSON.stringify(maps);
  const { changes } = mapChanges(list(now), readMaps(list(rows)))!;
  expect(checkMaps(changes)!.front).toHaveLength(mostRegions + 1);
});

withEngine('keeps changed ranges when their list is above the output limit of the user', async () => {
  const regions = Array.from({ length: 32 }, (_, i) => ({ offset: i * 8, address: 0x1000 * (i + 1), size: 8 }));
  const many = { ...target, regions };
  const { id } = await createContext({ name: 'banks.bin', data, target: many });
  const session = await startSession();
  onTestFinished(() => session.close());
  const start = () => session.open({ name: 'banks.bin', data, target: many }, { contextId: id, enableCache: false, deferAnalysis: true, maxOutputBytes: 1024 });
  await start();
  const added = await session.fileMaps({ kind: 'add', offset: 16, address: '0x90000', size: 4 });
  expect(added.map(({ address }) => address)).toEqual([...regions.map(({ address }) => '0x' + address.toString(16)), '0x90000']);
  expect(await session.checkpoint()).toBe(true);
  await session.close();
  await start();
  expect((await session.executeCommand('p8 4 @ 0x90000')).trim()).toBe('10111213');
});

withEngine('does not take unlocking for a change of the ranges, and a range that is mapped later can be written', async () => {
  const elf = fixture('tiny');
  const { id } = await createContext({ name: 'tiny', data: elf });
  const start = async () => {
    const session = await startSession();
    onTestFinished(() => session.close());
    await session.open({ name: 'tiny', data: elf }, { contextId: id, enableCache: false, deferAnalysis: true });
    return { session, ranges: (await session.executeCommand('omlj')).replace(/"map":\d+,/g, '') };
  };
  const first = await start();
  first.session.setWriteMode(true);
  await first.session.editAnnotation({ kind: 'comment', address: '0x401000', value: 'unlocked' });
  await first.session.close();

  const { session, ranges } = await start();
  expect(ranges).toBe(first.ranges);
  session.setWriteMode(true);
  await session.fileMaps({ kind: 'add', offset: 0x10, address: '0x90000', size: 0x10 });
  await session.executeCommand('wx 90 @ 0x90001');
  expect([...session.readMemory('0x90000', 3)]).toEqual([elf[0x10], 0x90, elf[0x12]]);
});

withEngine('keeps ranges that were mapped and removed in the terminal, and names one of another file', async () => {
  const { id } = await createContext({ name: 'banks.bin', data, target });
  let { session, read } = await open(id);
  await session.executeCommand('om 3 0xa000 0x10 0x10 r-- extra');
  await session.executeCommand('om- 1');
  await session.checkpoint();
  const kept = await read();
  expect(kept[0]).toContain('"name":"extra"');
  expect(session.snapshot().notices).toEqual([]);
  await session.close();
  ({ session, read } = await open(id));
  expect(await read()).toEqual(kept);

  await session.executeCommand('aei; aeim');
  await session.checkpoint();
  expect((await read()).join()).toContain('mem.0x100000_0xf0000');
  expect(session.snapshot().notices).toEqual([]);

  await session.executeCommand('on malloc://64 0xb000');
  await session.checkpoint();
  expect(session.snapshot().notices.map(({ message }) => message)).toEqual([expect.stringContaining('does not keep the mapped range at 0xb000')]);
  await expect(session.fileMaps({ kind: 'add', offset: 0xf8, address: '0xc000', size: 16 })).rejects.toThrow('ends at file offset 0x108, but the file ends at 0x100');
  await expect(session.fileMaps({ kind: 'show', id: 99 })).rejects.toThrow('no mapped range 99');
  const [added] = (await session.fileMaps({ kind: 'add', offset: 0, address: '0xc000', size: 16 })).filter(({ address }) => address === '0xc000');
  expect([...session.readMemory('0xc000', 2)]).toEqual([0, 1]);
  expect((await session.fileMaps({ kind: 'remove', id: added.id })).some(({ address }) => address === '0xc000')).toBe(false);
});
