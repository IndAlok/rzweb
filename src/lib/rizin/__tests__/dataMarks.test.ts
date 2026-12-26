import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it, type TestContext } from 'vitest';
import type { InstructionEdit } from '../../../../mcp/src/analysisInspection';
import { stripAnsi } from '../../utils/format';
import { requireAddress } from '../analysisModel';
import { readListing } from '../listing';
import { fixture, fixtures, later, parity, reference, startSession, withEngine } from './engine';

type File = Parameters<Awaited<ReturnType<typeof startSession>>['open']>[0] & { data: Uint8Array };

async function opened(file: File, { onTestFinished }: Pick<TestContext, 'onTestFinished'>, analysisDepth = 1) {
  const { createContext } = await import('../contextStore');
  const session = await startSession();
  onTestFinished(() => session.close());
  const config = { contextId: (await createContext(file)).id, deferAnalysis: true, analysisDepth };
  await session.open(file, config);
  await session.startAnalysisJob();
  return {
    session,
    // pd has a status of its own where the first bytes are no instruction.
    ask: async (command: string) => stripAnsi((await session.executeCommandDetailed(command)).output).trim(),
    reopen: async () => {
      await session.close();
      await session.open(file, { ...config, noAnalysis: true });
    },
  };
}

const lists = 'Cdlj;Csl;Cfl';

parity('marks data, numbers, text and records like the release does, also after reopening', async context => {
  const { session, ask, reopen } = await opened({ name: 'tables', data: fixture('tables') }, context);
  const original = await ask(lists);
  const edits: [string, InstructionEdit, string][] = [
    ['0x402012', { kind: 'clear-data' }, 'Cs-'],
    ['0x402012', { kind: 'mark-string', encoding: '8bit', bytes: 4 }, 'Csb 4'],
    ['0x40201e', { kind: 'clear-data', bytes: 10 }, 'Cs- @@='],
    ['0x40201e', { kind: 'mark-string', encoding: 'utf8' }, 'Cs8'],
    ['0x402023', { kind: 'mark-data', bytes: 5 }, 'Cd 5'],
    ['0x402040', { kind: 'mark-items', size: 4, count: 3 }, 'Cd 4 3'],
    ['0x402044', { kind: 'number-base', base: 'octal' }, 'ahi o'],
    ['0x402050', { kind: 'mark-format', format: 'x4x4d4 one two three' }, "Cf 12 'x4x4d4 one two three'"],
    ['0x402060', { kind: 'mark-format', format: 'zd4 text number', bytes: 9 }, "Cf 9 'zd4 text number'"],
  ];
  const commands = edits.map(([at, , command]) => command === 'Cs- @@=' ? 'Cs- @@= 0x40201e 0x402023' : command + ' @ ' + at);
  // the order of several labels at one address changes with a saved project.
  const listings = 'pd 4 @ 0x402012;pd 3 @ 0x402040;pd 1 @ 0x402050;pd 1 @ 0x402060';
  const [marks, shown] = reference(resolve(fixtures!, 'tables'), ['aa;' + commands.join(';') + ';' + lists, listings]);
  for (const [at, edit] of edits) expect(await session.editInstruction(at, edit), at).toMatchObject({ changed: true });
  for (const [at, edit] of edits.filter(([, { kind }]) => kind !== 'clear-data')) {
    expect(await session.editInstruction(at, edit), at + ' again').toMatchObject({ changed: false });
  }
  for (let round = 0; round < 2; round++) {
    expect(await ask(lists)).toBe(marks);
    expect(await ask(listings)).toBe(shown);
    const row = async (at: number) => readListing(await session.getFunctionDetails(at, true)).lines[0];
    expect(await row(0x402012)).toMatchObject({ offset: 0x402012, size: 4, disasm: '.string "nort" ; len=4', type: 'data' });
    expect(await row(0x402044)).toMatchObject({ offset: 0x402044, size: 4, type: 'data' });
    expect(await row(0x402050)).toMatchObject({ offset: 0x402050, size: 12, type: 'data', disasm: expect.stringContaining('three') });
    expect(session.describeDecodeOverrides('0x402055').data).toEqual([
      { offset: 0x402050, size: 12, type: 'Cf', name: 'x4x4d4 one two three' }]);
    expect(session.describeDecodeOverrides('0x402050').instruction).toBe('pf x4x4d4 one two three # size=12');
    await reopen();
  }

  await session.editInstruction('0x402012', { kind: 'clear-data', bytes: 0x60 });
  expect((await ask(lists)).match(/0x4020[1-6]/g)).toEqual(null);
  for (const at of ['0x402012', '0x402018', '0x40201e', '0x402023']) await session.editInstruction(at, { kind: 'mark-string', encoding: '8bit' });
  expect(await ask(lists)).toBe(original);
});

parity('makes room for a mark in the data that the full analysis found', async context => {
  const { session, ask, reopen } = await opened({ name: 'tables', data: fixture('tables') }, context, 2);
  // it marks everything from one address in use to the next, rizin 0.10 only up to the end of the segment.
  expect(session.describeDecodeOverrides('0x403e38').data).toMatchObject([...later ? [] : [{ offset: 0x402008, size: 8216 }], { offset: 0x403e38, size: 8 }]);
  await expect(session.editInstruction('0x402018', { kind: 'mark-string', encoding: '8bit' })).resolves.toMatchObject({ changed: false });
  await expect(session.editInstruction('0x402020', { kind: 'clear-data' })).rejects
    .toThrow('0x402020 is inside of the text "east" at 0x40201e');
  await expect(session.editInstruction('0x403e5c', { kind: 'mark-data', bytes: 12 })).rejects.toThrow('overlaps data at 0x403e58');
  const edits: [string, InstructionEdit, string][] = [
    ['0x403e38', { kind: 'clear-data' }, 'Cd- @ 0x403e38' + (later ? '' : ';Cd 8216 @ 0x402008')],
    ['0x402012', { kind: 'clear-data' }, 'Cs- @ 0x402012'],
    ['0x402012', { kind: 'mark-string', encoding: '8bit', bytes: 4 }, 'Cd 10 @ 0x402008;Csb 4 @ 0x402012'],
    ['0x403e58', { kind: 'mark-format', format: 'x8x8 tag value' }, "Cd- @@= 0x403e58 0x403e60;Cf 16 'x8x8 tag value' @ 0x403e58"],
    ['0x403e68', { kind: 'mark-items', size: 4, count: 4 }, 'Cd 4 4 @ 0x403e68'],
  ];
  const listings = 'pd 3 @ 0x402008;pd 2 @ 0x403e58';
  const [marks, shown] = reference(resolve(fixtures!, 'tables'), ['aaa;' + edits.map(([, , command]) => command).join(';') + ';' + lists, listings]);
  for (const [at, edit] of edits) expect(await session.editInstruction(at, edit), at).toMatchObject({ changed: true });
  for (let round = 0; round < 2; round++) {
    // rizin names a mark after one of the labels there.
    expect((await ask(lists)).replace('obj.palette', 'palette')).toBe(marks);
    expect(await ask(listings)).toBe(shown);
    await reopen();
  }
});

parity('a mark inside of another one is cleared alone', async context => {
  for (const [outer, inner] of [['Cf 12 xxx', 'Cf 2 w'], ['Cd 12', 'Cd 4'], ['Cd 12', 'Cf 2 w']]) {
    const { session, ask, reopen } = await opened({ name: 'debug-pie', data: fixture('debug-pie') }, context);
    await session.executeCommand(outer + ' @ 0x2004');
    await session.executeCommand(inner + ' @ 0x2008');
    await session.editInstruction('0x2008', { kind: 'clear-data' });
    const [marks] = reference(resolve(fixtures!, 'debug-pie'), ['aa;' + outer + ' @ 0x2004;' + lists]);
    for (let round = 0; round < 2; round++) {
      expect(await ask(lists), outer + ', ' + inner).toBe(marks);
      await reopen();
    }
    await session.close();
  }
});

withEngine('marked bytes neither jump nor call', async context => {
  const { session, ask } = await opened({ name: 'tables', data: fixture('tables') }, context);
  await ask('axC 0x401106 @ 0x402013;axc 0x401106 @ 0x402048;axC 0x401106 @ 0x402052;axd 0x402060 @ 0x402044;axC 0x401106 @ 0x40205a');
  const refs = async () => (JSON.parse(await ask('axlj')) as { from: number; type: string }[])
    .filter(({ from }) => from > 0x402000 && from < 0x403000).map(({ from, type }) => requireAddress(from) + ' ' + type);
  expect(await refs()).toHaveLength(5);
  await session.editInstruction('0x402012', { kind: 'clear-data' });
  await session.editInstruction('0x402012', { kind: 'mark-string', encoding: 'utf8' });
  await session.editInstruction('0x402040', { kind: 'mark-items', size: 4, count: 3 });
  await session.editInstruction('0x402050', { kind: 'mark-format', format: 'x4d2 id count' });
  expect(await refs()).toEqual(['0x402044 DATA', '0x40205a CALL']);
});

const wide = (text: string, bytes: 2 | 4, bigEndian: boolean) => {
  const data = new Uint8Array([...text].length * bytes);
  const view = new DataView(data.buffer);
  [...text].forEach((letter, i) => bytes === 2 ? view.setUint16(i * 2, letter.charCodeAt(0), !bigEndian)
    : view.setUint32(i * 4, letter.codePointAt(0)!, !bigEndian));
  return data;
};

// both files have room for texts there.
for (const [name, offset, start, bigEndian] of [['tables', 0x2050, 0x402050, false], ['ppc.o', 0x1cc, 0x80001cc, true]] as const) {
  parity('marks wide text in the byte order of ' + name, async context => {
    const data = fixture(name);
    const texts = [wide('😀 ab\0', 4, bigEndian), wide('grüße я\0', 2, bigEndian)];
    data.set(texts[0], offset);
    data.set(texts[1], offset + 32);
    const folder = mkdtempSync(join(tmpdir(), 'rzweb-marks-'));
    context.onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    writeFileSync(join(folder, name), data);
    const places = [start, start + 32].map(requireAddress);
    const [marks, shown] = reference(join(folder, name), [
      'aa;' + places.map((at, i) => ['CsW ', 'Csw '][i] + texts[i].length * 2 + ' @ ' + at).join(';') + ';' + lists, 'pd 1 @@= ' + places.join(' ')]);
    const { session, ask, reopen } = await opened({ name, data }, context);
    await session.editInstruction(places[0], { kind: 'mark-string', encoding: 'utf32' });
    await session.editInstruction(places[1], { kind: 'mark-string', encoding: 'utf16' });
    for (let round = 0; round < 2; round++) {
      expect(await ask(lists)).toBe(marks);
      expect(await ask('pd 1 @@= ' + places.join(' '))).toBe(shown);
      expect(session.describeDecodeOverrides(places[1]).data).toMatchObject([{ size: texts[1].length, type: 'Cs', name: 'grüße я' }]);
      await reopen();
    }
  });
}

parity('marks a raw big endian file, where rizin takes no wide text', async context => {
  const data = Uint8Array.of(...wide('abc\0', 2, true), ...wide('grüße\0', 2, true), 0x63, 0x61, 0x66, 0xe9, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8);
  const folder = mkdtempSync(join(tmpdir(), 'rzweb-marks-'));
  context.onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(join(folder, 'raw.bin'), data);
  const target = ['-a', 'mips', '-b', '32', '-m', '0x1000', '-E', 'big'];
  const [marks, shown] = reference(join(folder, 'raw.bin'), ["Cf 12 'z(utf16be) name' @ 0x1008;Csb 5 @ 0x1014;Cd 2 @ 0x101a;Cf 4 'x4 code' @ 0x101c;" + lists,
    'pd 4 @ 0x1008'], target);
  const { session, ask, reopen } = await opened({ name: 'raw.bin', data, target: { arch: 'mips', bits: 32, bigEndian: true, base: '0x1000' } }, context);
  const mark = (at: string, encoding: 'utf8' | '8bit' | 'utf16', bytes?: number) => session.editInstruction(at, { kind: 'mark-string', encoding, bytes });
  await expect(mark('0x1014', 'utf8')).rejects.toThrow('The bytes at 0x1014 are no UTF-8 text.');
  await expect(mark('0x1000', 'utf16')).rejects.toThrow('Rizin takes UTF-16 text only from four characters on.');
  await expect(mark('0x1008', 'utf16', 8)).rejects.toThrow('Leave out the number of bytes.');
  await expect(mark('0x1008', 'utf16')).rejects.toThrow('In a raw file, mark a record with the format z(utf16be) instead.');
  await session.editInstruction('0x1008', { kind: 'mark-format', format: 'z(utf16be) name', bytes: 12 });
  await mark('0x1014', '8bit');
  await session.editInstruction('0x101a', { kind: 'mark-items', size: 2, count: 1 });
  await session.editInstruction('0x101c', { kind: 'mark-format', format: 'x4 code' });
  expect(await ask(lists)).toBe(marks);
  expect(await ask('pd 4 @ 0x1008')).toBe(shown);
  await reopen();
  // a project of rizin has the text only up to its first byte that is no utf-8.
  expect(await ask(lists)).toBe(marks.replace('8bit[5] "caf\\xe9"', 'ascii[5] "caf"'));
});

withEngine('refuses a mark that covers another one, and text or formats that rizin cannot read', async context => {
  const { session, ask } = await opened({ name: 'tables', data: fixture('tables') }, context);
  const before = await ask(lists);
  const refused = (at: string, edit: InstructionEdit) => expect(session.editInstruction(at, edit), at + JSON.stringify(edit)).rejects;
  await refused('0x40201f', { kind: 'mark-data', bytes: 8 }).toThrow('This range of 8 bytes overlaps the text "east" at 0x40201e. Clear that mark first.');
  await refused('0x402011', { kind: 'mark-string', encoding: 'utf8' }).toThrow('The bytes at 0x402011 are no UTF-8 text.');
  await refused('0x402017', { kind: 'mark-string', encoding: 'utf8' }).toThrow('No text starts at 0x402017.');
  await refused('0x402012', { kind: 'mark-string', encoding: 'utf8', bytes: 5 }).toThrow('overlaps');
  await refused('0x402040', { kind: 'mark-format', format: 'k nothing' }).toThrow('Rizin reads no field with this format.');
  await refused('0x402040', { kind: 'mark-format', format: 'z text' }).toThrow('Rizin cannot tell the size of this format. Enter its number of bytes.');
  await refused('0x402040', { kind: 'mark-format', format: 'x4 a\nx4 b' }).toThrow('in one line');
  await refused('0x402040', { kind: 'mark-items', size: 3 as 4, count: 2 }).toThrow('1, 2, 4 or 8 bytes');
  await refused('0x402040', { kind: 'mark-items', size: 8, count: 4096 }).toThrow('readable mappings');
  await refused('0x10', { kind: 'mark-string', encoding: 'utf8' }).toThrow('No mapping contains 0x10.');
  await refused('0x402020', { kind: 'clear-data' }).toThrow('No mark starts at 0x402020. 0x402020 is inside of the text "east" at 0x40201e.');
  await refused('0x402040', { kind: 'clear-data', bytes: 16 }).toThrow('No mark starts in these bytes.');
  expect(await ask(lists)).toBe(before);
});

(existsSync(resolve(fixtures ?? '', 'layouts')) ? parity : it.skip)('a type over a mark is named, because listings show it first', async context => {
  const { session, ask } = await opened({ name: 'layouts', data: fixture('layouts') }, context, 2);
  const { overrides } = await session.editInstruction('0x404080', { kind: 'mark-format', format: 'x4 one' });
  expect(overrides).toMatchObject({ data: [{ type: 'Cf', name: 'x4 one' }], type: { name: 'first', type: 'uint8_t [56]', address: '0x404080' } });
  expect(await ask('pd 1 @ 0x404080')).toContain('uint8_t');
  expect(session.describeDecodeOverrides('0x404084').type).toMatchObject({ name: 'first' });
  await session.editTypedAddress('0x404080', { kind: 'remove' });
  expect(session.describeDecodeOverrides('0x404080').type).toBeNull();
  expect(await ask('pd 1 @ 0x404080')).toMatch(/one/);
});
