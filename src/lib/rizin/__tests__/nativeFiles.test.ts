import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import type { RizinModule } from '../RizinLoader';
import { RizinSession } from '../rizinSession';
import { createContext } from '../contextStore';
import { describe, linkImports, offsetsIn, readTable, tables, type Table, parseRecords } from '../records';
import { stripAnsi } from '../../utils/format';
import { parseNativeJson } from '../nativeJson';
import { Archive } from '../../../../mcp/src/containers/archive';
import { finish, whole } from '../../../../mcp/src/containers/container';
import { FileBytes } from '../../../../mcp/src/fileBytes';
import { flagName } from '../../../../mcp/src/flags';
import { visibleMapping } from '../../../../mcp/src/location';
import { targets, type RawTarget } from '../../../../mcp/src/target';
import { containers, downloaded, fixture, fixtures, later, native, older, parity, reference, runtime, startSession, withEngine, written } from './engine';

// pe64.exe ends with an empty import directory, filled here.
function withImports(file: Uint8Array) {
  const data = file.slice();
  const view = new DataView(data.buffer);
  const header = view.getUint32(0x3c, true);
  const section = header + 24 + view.getUint16(header + 20, true) + 40 * (view.getUint16(header + 6, true) - 1);
  const [rva, size, start] = [12, 16, 20].map(field => view.getUint32(section + field, true));
  const word = (at: number, value: number) => view.setUint32(start + at, value && rva + value, true);
  view.setUint32(section + 8, size, true);
  view.setUint32(header + 24 + 112 + 12, 40, true);
  [0x40, 0, 0, 0x80, 0x60].forEach((value, i) => word(4 * i, value));
  for (const list of [0x40, 0x60]) [0x90, 0xa0].forEach((value, i) => word(list + 8 * i, value));
  for (const [at, name] of [[0x80, 'KERNEL32.dll'], [0x92, 'ExitProcess'], [0xa2, 'GetTickCount']] as const) {
    data.set(new TextEncoder().encode(name), start + at);
  }
  return data;
}

function machoRelocations(file: Uint8Array) {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const text = (at: number) => new TextDecoder().decode(file.subarray(at, file.indexOf(0, at)));
  const entries: { address: number; symbol: number | null }[] = [];
  let [symbols, strings] = [0, 0];
  for (let i = 0, at = 32; i < view.getUint32(16, true); i++, at += view.getUint32(at + 4, true)) {
    const command = view.getUint32(at, true);
    if (command === 2) [symbols, strings] = [view.getUint32(at + 8, true), view.getUint32(at + 16, true)];
    for (let n = 0; command === 0x19 && n < view.getUint32(at + 64, true); n++) {
      const section = at + 72 + 80 * n;
      for (let k = 0; k < view.getUint32(section + 60, true); k++) {
        const entry = view.getUint32(section + 56, true) + 8 * k;
        const word = view.getUint32(entry + 4, true);
        entries.push({ address: Number(view.getBigUint64(section + 32, true)) + view.getUint32(entry, true), symbol: word >>> 27 & 1 ? word & 0xffffff : null });
      }
    }
  }
  return entries.map(({ address, symbol }) => [address, symbol === null ? '' : text(strings + view.getUint32(symbols + 16 * symbol, true)).replace(/^_/, '')].join(' ')).sort();
}

type Named = { name: string; offset: number; vaddr: number; count: number; size: number };
// native omits mach-o symbols below address 100 and unknown relocations.
function repaired(name: string, table: Table, ours: Named[], theirs: Named[], flags: Named[]): [unknown[], unknown[]] {
  const low = (rows: Named[]) => rows.filter(row => row.name.startsWith('sym.') && row.offset < 100);
  if (table === 'tccj' && ['arm.o', 'raw.bin'].includes(name)) return [ours, armConventions(theirs)];
  if (name === 'mac.o') {
    if (table === 'isj' || table === 'iEj') return [ours.filter(row => row.vaddr >= 100), theirs];
    if (table === 'flj') return [ours.filter(row => !row.name.startsWith('reloc.') && !low([row]).length), theirs];
    if (table === 'fslj') {
      const more: Record<string, number> = { relocs: flags.filter(row => row.name.startsWith('reloc.')).length, symbols: low(flags).length };
      return [ours, theirs.map(row => ({ ...row, count: row.count + (more[row.name] ?? 0) }))];
    }
  }
  // relocations are written into the code. mach-o also gets eight bytes per target.
  if (table === 'omlj' && ['mac.o', 'ppc.o'].includes(name)) {
    const maps = written(theirs as (Named & { from: number; to: number; map: number })[], name === 'mac.o' ? [''] : ['.text', '.eh_frame'], { fd: 5, paddr: null } as object);
    if (name === 'ppc.o') return [ours, maps];
    const from = maps[0].to + 8;
    const added = { map: 1, fd: 4, delta: 0, from, to: from + 8 * 12, perm: 'r--', name: 'vmap.reloc-targets', paddr: null };
    return [ours, [added, ...maps.map(map => ({ ...map, map: map.map + 1 }))]];
  }
  // half word relocations are two bytes.
  if (name === 'ppc.o' && table === 'flj') {
    const half = /^reloc\.(target\.)?(counter|\.rodata\.str1\.1)(\.[0-9a-f]+)?$/;
    return [ours, theirs.map(row => half.test(row.name) ? { ...row, size: 2 } : row)];
  }
  return [ours, theirs];
}
// arm passes four register arguments, swift self in r10 and error in r8.
const armConventions = (rows: { name: string }[]) => rows.map(row => row.name === 'arm32' ? { ...row, args: ['r0', 'r1', 'r2', 'r3'] }
  : row.name === 'swift' ? { ...row, self: 'r10', error: 'r8' } : row);

parity(
  'matches all Explorer records of each file format',
  async ({ onTestFinished }) => {
    const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(resolve(tmpdir(), 'rzweb-tables-'));
    onTestFinished(() => rmSync(dir, { recursive: true }));
    writeFileSync(resolve(dir, 'imports.exe'), withImports(fixture('pe64.exe')));
    const session = await startSession();
    onTestFinished(() => session.close());
    const commands = Object.keys(tables) as Table[];
    const raw = { arch: 'arm', bits: 32, bigEndian: false, base: 0x4000 };
    const atZero: Record<string, string[]> = {};
    const slots: Record<string, number[]> = {};
    const lookups: Record<string, number[]> = {};
    for (const name of ['debug-pie', 'tiny', 'elf32', 'zero.elf', 'libexample.so', 'arm.o', 'pe64.exe', 'records-pe64.exe',
      'imports.exe', 'mac.o', 'win32.obj', 'mips.o', 'ppc.o', 'constant.wasm', 'raw.bin']) {
      const file = resolve(name === 'imports.exe' ? dir : fixtures!, name);
      const target = name === 'raw.bin' ? raw : undefined;
      const extra = target ? ['-n', '-a', raw.arch, '-b', String(raw.bits), '-m', String(raw.base), '-E', 'little'] : [];
      // native needs this to find multi-script text.
      if (name === 'libexample.so') extra.push('-e', 'search.str.check_ascii_freq=false');
      // native 0.9.1 double frees mac.o header fields on close.
      const outputs = reference(file, [...commands, 'q!!'], extra);
      await session.open({ name, data: Uint8Array.from(readFileSync(file)), target },
        { deferAnalysis: true, enableCache: false, noAnalysis: Boolean(target) });
      const found = {} as Record<Table, ReturnType<typeof describe>[]>;
      for (const [index, table] of commands.entries()) {
        const ours = readTable(table, await session.executeCommandDetailed(table), target);
        const theirs = /^(?:No file loaded\.)?$/.test(outputs[index]) ? [] : parseRecords(table, outputs[index], target);
        if (name === 'zero.elf' && table === 'izzj') {
          // native adds the first segment's offset to string places.
          const rows = ours as { string: string; paddr: number }[];
          const bytes = Buffer.from(fixture(name));
          expect.soft(rows.map(({ paddr, string }) => bytes.toString('latin1', paddr, paddr + string.length))).toEqual(rows.map(row => row.string));
          const texts = (list: unknown[]) => (list as typeof rows).map(row => row.string);
          expect.soft(texts(ours)).toEqual(texts(theirs));
        } else if (table === 'Loj' || table === 'Lcj') {
          // native also reaches live processes and shared memory, and has only rizin's plugins.
          const hostOnly = ['debug', 'procpid', 'ptrace', 'self', 'shm'];
          const [here, there] = [ours, theirs].map(list => (list as { name: string }[]).filter(row => !hostOnly.includes(row.name)));
          expect.soft(here.filter(row => table === 'Loj' || there.some(({ name }) => name === row.name)), name + ' ' + table).toEqual(there);
        } else if (table === 'arpj' && later) {
          // 32-bit x86 also lists float and vector registers.
          const known = new Set((theirs as { name: string }[]).map(row => row.name));
          expect.soft((ours as { name: string }[]).filter(row => known.has(row.name)), name + ' ' + table).toEqual(theirs);
        } else if (name === 'mips.o' && table === 'flj' && later) {
          // without an entry, rizin looks for gp from 0. native reads ffffffff there as mips iii `sd`, which mips32 lacks.
          const [pc, rest] = [true, false].map(own => [ours, theirs].map(list => (list as { name: string; offset: number }[]).filter(row => (row.name === 'pc') === own)));
          expect.soft(pc.map(rows => rows.map(row => row.offset)), 'pc of mips.o').toEqual([[0], [40]]);
          expect.soft(rest[0], name + ' ' + table).toEqual(rest[1]);
        } else if (name === 'mac.o' && table === 'irj') {
          expect.soft(theirs).toEqual([]);
          expect.soft((ours as unknown as Named[]).map(row => row.vaddr + ' ' + (row.name ?? '')).sort(), name + ' ' + table).toEqual(machoRelocations(fixture(name)));
        } else {
          const [here, there] = repaired(name, table, ours as unknown as Named[], theirs as unknown as Named[], (found.flj ?? []).map(row => row.value as unknown as Named));
          expect.soft(here, name + ' ' + table).toEqual(there);
        }
        found[table] = ours.map(row => describe(row, table));
      }
      const zero = [...found.isj, ...found.iSSj].filter(row => row.exact === '0x0').map(row => row.name);
      if (zero.length) atZero[name] = zero;
      const flagged = (prefix: string, at: string | null) => found.flj.filter(row => row.exact === at && row.name.startsWith(prefix)).length;
      const imports = linkImports(found.iij.map(row => row.value as { name: string }), found.irj.map(row => row.value));
      if (imports.length) slots[name] = imports.map(row => row.relocations.length);
      for (const row of imports) {
        for (const at of row.relocations) expect.soft(flagged('reloc.' + row.name.replace(/_+$/, ''), at), row.name + ' ' + at).toBe(1);
      }
      lookups[name] = [found.aslj.length, found.arpj.length, found.aoda.length];
      if (name === 'debug-pie') {
        expect(found.ixj.length).toBeGreaterThan(0);
        expect(found.iVj.map(row => row.name + ' ' + row.detail)).toContain('GLIBC_2.34 libc.so.6');
        const slot = found.irj.find(row => row.name === '__libc_start_main')!;
        expect([slot.exact, slot.destination]).toEqual(['0x3fc0', '0x4030']);
        expect(flagged('reloc.target.__libc_start_main', '0x4030')).toBe(1);
      }
      if (name === 'imports.exe') {
        expect(found.iij.map(row => [row.name, row.exact])).toEqual([['ExitProcess', '0x140004060'], ['GetTickCount', '0x140004068']]);
        for (const row of found.iij) expect(flagged('sym.imp.KERNEL32.dll_' + row.name, row.exact)).toBe(1);
      }
    }
    expect(atZero).toEqual({
      'debug-pie': ['LOAD0', 'ehdr'], 'libexample.so': ['LOAD0', 'ehdr'], 'zero.elf': ['main', 'LOAD0', 'ehdr'],
      'mac.o': ['_inc', 'ltmp0', ''], 'win32.obj': ['.text', '_inc'],
    });
    expect(slots).toEqual({
      'debug-pie': [1, 1, 1, 1, 1, 1], tiny: [1, 1], 'libexample.so': [1, 1, 1, 1], 'arm.o': [5], 'imports.exe': [0, 0],
    });
    expect(lookups).toMatchObject({
      tiny: [363, 149, 1411], 'arm.o': [44, later ? 116 : 115, 162], 'mips.o': [44, 74, 252], 'ppc.o': [0, later ? 305 : 244, 1343], 'constant.wasm': [0, 3, 0],
    });
  },
);

withEngine('leads from the relocations of a windows program to their bytes', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  const data = fixture('pe32.exe');
  for (const loadBase of [undefined, '0x10000000']) {
    const file = { name: 'pe32.exe', data };
    await session.open(file, { deferAnalysis: true, contextId: (await createContext({ ...file, loadBase })).id });
    const { items, maps } = await session.readRecords('irj');
    const offsetIn = offsetsIn(maps, data.length);
    const rows = items.map(row => describe(row, 'irj', offsetIn));
    expect(rows.map(({ exact, physical }) => [exact, physical])).toEqual(
      [0x1000, 0x10ec, 0x10f4, 0x1117].map(at => ['0x' + (Number(loadBase ?? 0x400000) + at).toString(16), at - 0xc00]));
    for (const { exact, physical } of rows) expect(session.mappedPage(exact!).fileOffset).toBe('0x' + physical!.toString(16));
  }
});

withEngine('reads every table without a change to the project', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  const file = { name: 'debug-pie', data: fixture('debug-pie') };
  await session.open(file, { deferAnalysis: true, contextId: (await createContext(file)).id });
  await session.startAnalysisJob();
  await session.flush();
  const before = session.snapshot();
  expect(before).toMatchObject({ isDirty: false, pendingSave: false, analysisState: 'complete' });
  for (const table of Object.keys(tables) as Table[]) {
    await session.readRecords(table);
    const { isDirty, pendingSave, analysisState, analyzed } = session.snapshot();
    expect({ isDirty, pendingSave, analysisState, analyzed }, table)
      .toEqual({ isDirty: false, pendingSave: false, analysisState: 'complete', analyzed: before.analyzed });
  }
});

withEngine('gives a record a file offset only where the file holds the bytes of its address', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  const refused: Record<string, number> = {};
  for (const name of ['debug-pie', 'high.elf', 'zero.elf', 'arm.o', 'records-pe64.exe', 'win32.obj', 'mac.o', 'fixture.nes']) {
    const data = fixture(name);
    await session.open({ name, data }, { deferAnalysis: true, enableCache: false });
    const read = async (table: Table) => readTable(table, await session.executeCommandDetailed(table));
    const maps = await read('omlj');
    const offsetIn = offsetsIn(maps, data.length);
    const rows = [];
    for (const table of ['isj', 'iEj', 'iij', 'iej', 'ieej', 'iMj', 'irj', 'iSj', 'iSSj', 'izzj'] as const) {
      for (const row of await read(table)) {
        rows.push({ table, ...describe(row, table, offsetIn) });
        if (describe(row, table).physical !== rows[rows.length - 1].physical) refused[name] = (refused[name] ?? 0) + 1;
      }
    }
    const written = new Set(rows.filter(row => row.table === 'irj').map(row => row.exact));
    const both = rows.filter(row => row.physical !== null && row.exact && !written.has(row.exact) &&
      visibleMapping(maps, row.exact)?.map.perm.includes('r'));
    expect(both.length, name).toBeGreaterThan(2);
    const mapped = stripAnsi(await session.executeCommand('p8 @@@= ' + both.map(row => row.exact + ' 1').join(' '))).trim().split('\n');
    expect(both.map((row, i) => [row.table, row.name, mapped[i]]), name)
      .toEqual(both.map(row => [row.table, row.name, Buffer.from(data.subarray(row.physical!, row.physical! + 1)).toString('hex')]));
    if (name === 'fixture.nes') {
      expect(rows.find(row => row.name === 'PPU_CTRL_REG1')).toMatchObject({ exact: '0x2000', physical: null });
      expect(rows.find(row => row.name === 'NMI_VECTOR_START_ADDRESS')).toMatchObject({ exact: '0xfffa', physical: null });
    }
  }
  // 0.9.1 reads the start of a pe without relocations as a relocation table.
  expect(refused).toEqual({ 'zero.elf': 1, 'win32.obj': 2, ...later ? {} : { 'records-pe64.exe': 1, 'mac.o': 1 }, 'fixture.nes': 22 });
});

// loaded rizin projects reorder flags at one address, ours keep theirs.
const byName = (list: { name: string }[]) => [...list].sort((a, b) => (a.name < b.name ? -1 : 1));

parity('keeps flags, aliases and a renamed space like native, live and after a project reload', async ({ onTestFinished }) => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { createContext } = await import('../contextStore');
  const dir = mkdtempSync(resolve(tmpdir(), 'rzweb-flags-'));
  onTestFinished(() => rmSync(dir, { recursive: true }));
  const project = resolve(dir, 'flags.rzdb');
  const address = '0xffff800000001001';
  const expected = reference(resolve(fixtures!, 'tiny'), [
    `fs notes;f+ point 4 @ ${address};fa after point+1 @ point+1;fsr notebook;fs *;flj`, 'fslj',
    `Ps ${project};Po ${project};flj`, 'fslj',
  ]).map(parseNativeJson);
  const file = { name: 'tiny', data: fixture('tiny') };
  const { id: contextId } = await createContext(file);
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open(file, { contextId, deferAnalysis: true });
  const flags = async () => {
    const read = async (report: string) => parseNativeJson(stripAnsi(await session.executeCommand(report)));
    return [await read('flj'), await read('fslj')];
  };
  await session.flags('*', { kind: 'new-space', name: 'notes' });
  await session.flags('notes', { kind: 'add', name: 'point', address, size: 4 });
  await session.flags('notes', { kind: 'alias', name: 'after', expression: 'point+1' });
  await session.flags('notes', { kind: 'rename-space', name: 'notebook' });
  expect(await flags()).toEqual(expected.slice(0, 2));
  await session.open(file, { contextId, deferAnalysis: true });
  const [list, spaces] = await flags();
  expect(list).toEqual(expected[0]);
  expect([byName(list), spaces]).toEqual([byName(expected[2]), expected[3]]);
  expect(list.filter((row: { name: string }) => ['point', 'after'].includes(row.name))).toMatchObject([
    { name: 'point', offset: '18446603336221200385', size: 4 }, { name: 'after', alias: 'point+1' },
  ]);
});

parity('changes one of two flags at an address like native, and nothing else', async ({ onTestFinished }) => {
  const { createContext } = await import('../contextStore');
  const address = '0xffff800000001001';
  const realname = `it's; a "name" \\ ~ @ 0 $(echo x) \`echo y\` | > # é`;
  const comment = 'größer; "a" ~ $(echo x)\nsecond line';
  const file = { name: 'tiny', data: fixture('tiny') };
  const expected = reference(resolve(fixtures!, 'tiny'), [
    `fs notes;f+ other 8 @ ${address};fs marks;f+ point 6 @ ${address};fa after point+1 @ point+1;fs *;`
      + `fN point '${realname.replace(/'/g, "\\'")}';fC point base64:${Buffer.from(comment).toString('base64')};fC after base64:eA==;flj`, 'fslj',
    'f+ point 6 @ 0x401000;f- after;flj',
  ]).map(parseNativeJson);
  const [changed, spaces, moved] = [byName(expected[0]), expected[1], byName(expected[2])];
  expect(expected[0]).toContainEqual({ name: 'point', realname, comment, size: 6, offset: '18446603336221200385' });
  const session = await startSession();
  onTestFinished(() => session.close());
  const { id: contextId } = await createContext(file);
  await session.open(file, { contextId, deferAnalysis: true });
  const read = async (report: string) => stripAnsi(await session.executeCommand(report)).trim();
  const flags = async () => [byName(parseNativeJson(await read('flj'))), parseNativeJson(await read('fslj'))];
  for (const name of ['marks', 'notes']) await session.flags('*', { kind: 'new-space', name });
  await session.flags('notes', { kind: 'add', name: 'point', address, size: 4 });
  await session.flags('notes', { kind: 'add', name: 'other', address, size: 8 });
  await session.flags('notes', { kind: 'alias', name: 'after', expression: 'point+1' });
  expect(await read('fl. @ point+1')).toContain('after');
  await read('fc point red');
  await session.flags('notes', { kind: 'change', name: 'after', comment: 'x' });
  await session.flags('notes', { kind: 'change', name: 'after', space: 'marks' });
  await session.flags('*', { kind: 'change', name: 'point', size: 6, realname, comment, space: 'marks' });
  expect(await flags()).toEqual([changed, spaces]);
  // `fc` clears a color.
  expect(new TextDecoder().decode(await session.exportProject('raw'))).toMatch(/^point=.*"color":"red"/m);

  const refused = async (change: Parameters<typeof session.flags>[1], message: string) => {
    await expect(session.flags('*', change)).rejects.toThrow(message);
    expect(await flags(), message).toEqual([changed, spaces]);
  };
  await refused({ kind: 'change', name: 'point', address: '0x401000' }, 'An alias refers to this flag. Remove that alias first.');
  await refused({ kind: 'change', name: 'after', address: '0x401000' }, 'An alias gets its address from another flag.');
  await refused({ kind: 'change', name: 'point', comment: 'x', space: 'missing' }, 'Unknown flag space.');
  await refused({ kind: 'change', name: 'point', size: 0 }, 'a positive 32-bit size');
  for (const realname of ['two\nlines', "ends here\\'; f+ more 1", 'ends here\\']) {
    await refused({ kind: 'change', name: 'point', realname }, 'Write the original name on one line, without a backslash at its end');
  }
  await refused({ kind: 'change', name: 'gone', size: 1 }, 'This flag no longer exists in the selected space.');

  await session.flags('*', { kind: 'remove', name: 'after' });
  await session.flags('*', { kind: 'change', name: 'point', address: '0x401000' });
  expect((await flags())[0]).toEqual(moved);
  await session.open(file, { contextId, deferAnalysis: true });
  const saved = (await flags())[0];
  expect(saved).toEqual(moved);
  const empty = saved.find((flag: { size: number; name: string }) => !flag.size && flagName.test(flag.name));
  await session.flags('*', { kind: 'change', name: empty.name, comment: 'marked' });
  await session.flags('*', { kind: 'change', name: 'point', realname: '', comment: '' });
  const last = (await flags())[0];
  expect(last.find((flag: { name: string }) => flag.name === empty.name)).toEqual({ ...empty, comment: 'marked' });
  expect(last.find((flag: { name: string }) => flag.name === 'point')).toEqual({ name: 'point', realname: 'point', size: 6, offset: 0x401000 });
});

withEngine('never runs the text of an alias', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'tiny', data: fixture('tiny') }, { deferAnalysis: true, enableCache: false });
  await session.executeCommand("fa odd 'main;f+ injected 1 @ 0x401000'");
  const odd = (await session.flags('*')).flags.find(flag => flag.name === 'odd');
  expect(odd?.alias).toBe('main;f+ injected 1 @ 0x401000');
  await expect(session.flags('*', { kind: 'change', name: 'odd', comment: 'x' })).rejects.toThrow('This alias is more than a flag and an offset.');
  const { flags } = await session.flags('*');
  expect(flags.find(flag => flag.name === 'odd')).toEqual(odd);
  expect(flags.some(flag => flag.name === 'injected')).toBe(false);
});

parity(
  'matches native raw maps, data and instructions on each supported profile',
  async () => {
    const file = resolve(fixtures!, 'raw.bin');
    const session = await startSession();
    const base = 0x4000;
    const data = Uint8Array.from(readFileSync(file));
    const reports = ['omlj', 'pxj 32', 'pdj 8'];
    try {
      for (const profile of targets) {
        const { arch, bits, bigEndian } = profile;
        const outputs = reference(file, reports, [
          '-n',
          '-a',
          arch,
          '-b',
          String(bits),
          '-m',
          String(base),
          '-E',
          bigEndian ? 'big' : 'little',
        ]);
        await session.open(
          { name: 'raw.bin', data, target: { ...profile, base } },
          { noAnalysis: true, enableCache: false },
        );
        expect(Number(session.getCurrentAddress())).toBe(base);
        for (const [i, report] of reports.entries()) {
          const actual = stripAnsi(await session.executeCommand(report));
          expect
            .soft(parseNativeJson(actual), arch + bits + ' ' + report)
            .toEqual(parseNativeJson(outputs[i]));
        }
      }
    } finally {
      await session.close();
    }
  },
);

parity(
  'matches two raw regions, including holes and restoration',
  async () => {
    const file = resolve(fixtures!, 'raw.bin');
    const data = Uint8Array.from(readFileSync(file));
    const target = {
      arch: 'arm',
      bits: 32,
      bigEndian: false,
      base: 16384,
      regions: [
        { offset: 0, address: 16384, size: 64 },
        { offset: 96, address: 32768, size: 128 },
      ],
    };
    const { createContext } = await import('../contextStore');
    const ctx = await createContext({ name: 'raw.bin', data, target });
    const reports = ['omlj', 'pxj 16 @ 16440', 'pxj 8 @ 32768', 'pxj 8 @ 32892', 'pdj 4 @ 32768'];
    const expected = reference(file, reports, [
      '-n',
      '-a',
      'arm',
      '-b',
      '32',
      '-m',
      '16384',
      '-c',
      'omr 1 64',
      '-c',
      'om 3 32768 128 96 r-x',
    ]);
    const session = await startSession();
    try {
      for (let round = 0; round < 2; round++) {
        await session.open(
          { name: 'raw.bin', data },
          { contextId: ctx.id, noAnalysis: true, enableCache: false },
        );
        for (const [i, report] of reports.entries()) {
          const output = stripAnsi(await session.executeCommand(report));
          expect.soft(parseNativeJson(output), round + ' ' + report).toEqual(parseNativeJson(expected[i]));
        }
        if (!round) expect(await session.checkpoint()).toBe(true);
      }
      session.setWriteMode(true);
      expect(() => session.resizeFile(100)).toThrow('Region 2 ends at file offset 0xe0, but the file ends at 0x64.');
      expect(session.snapshot().imageSize).toBe(256);
      expect(session.patchFile(96, 'ea').ok).toBe(true);
      expect(session.readMemory(32768, 2)).toEqual(Uint8Array.of(234, 97));
      session.replayEdit('undo');
      expect(session.readMemory(32768, 2)).toEqual(Uint8Array.of(96, 97));
    } finally {
      await session.close();
    }
  },
);

parity(
  'runs the native stage sequence, reusing only matching evidence',
  async () => {
    const { createContext } = await import('../contextStore');
    const { runtimeKey } = await import('../../../../mcp/src/stages');
    const manifest = JSON.parse(readFileSync(resolve(runtime!, 'manifest.json'), 'utf8'));
    const mod = createRequire(import.meta.url)(resolve(runtime!, 'rizin.js')) as RizinModule & {
      calledRun?: boolean;
    };
    if (!mod.calledRun)
      await new Promise<void>((done) => {
        mod.onRuntimeInitialized = done;
      });
    const previous = mod.runtimeKey;
    mod.runtimeKey = runtimeKey(manifest);
    const phases: string[] = [];
    const session = new RizinSession(mod, (event) => {
      if (event.event === 'job' && /^a{2,4}$/.test(event.job.phase)) phases.push(event.job.phase);
    });
    const path = resolve(fixtures!, 'tiny');
    const file = { name: 'tiny', data: Uint8Array.from(readFileSync(path)) };
    const ctx = await createContext(file);
    const open = (analysisDepth: number, extraArgs: string[] = []) =>
      session.open(file, { contextId: ctx.id, deferAnalysis: true, analysisDepth, extraArgs });
    try {
      await open(1);
      expect((await session.startAnalysisJob())?.phase).toBe('idle');
      expect(phases.splice(0)).toEqual(['aa']);
      await open(3);
      expect(session.isAnalysisComplete).toBe(false);
      expect((await session.startAnalysisJob())?.phase).toBe('idle');
      expect(phases.splice(0)).toEqual(['aaa', 'aaaa']);
      const nativeReports = reference(path, ['aflj', 'flj', 'axlj'], ['-c', 'aa', '-c', 'aaa', '-c', 'aaaa']);
      const restoredFunctions = parseNativeJson(stripAnsi(await session.executeCommand('aflj'))) as {
        name: string;
        signature: string;
      }[];
      const direct = parseNativeJson(nativeReports[0]) as typeof restoredFunctions;
      expect(restoredFunctions.find((f) => f.name === 'main')?.signature).toBe(
        direct.find((f) => f.name === 'main')?.signature,
      );
      // loading a project can change later analysis results, so an unbroken run is checked too.
      await open(3);
      expect(session.isAnalysisComplete).toBe(true);
      await open(3, ['-e', 'scr.color=0']);
      expect(session.isAnalysisComplete).toBe(true);
      await session.open(file, { analysisDepth: 3, deferAnalysis: true, enableCache: false });
      expect((await session.startAnalysisJob())?.phase).toBe('idle');
      for (const [i, cmd] of ['aflj', 'flj', 'axlj'].entries()) {
        expect(parseNativeJson(stripAnsi(await session.executeCommand(cmd)))).toEqual(
          parseNativeJson(nativeReports[i]),
        );
      }
      const cachedConfig = { analysisDepth: 2, deferAnalysis: true, enableCache: true };
      await session.open(file, cachedConfig);
      await session.executeCommand('aaa');
      expect(session.isAnalysisComplete).toBe(false);
      phases.length = 0;
      expect((await session.startAnalysisJob())?.phase).toBe('idle');
      expect(phases.splice(0)).toEqual(['aa', 'aaa']);
      await session.open(file, cachedConfig);
      expect(session.cacheHit).toBe(true);
      expect(session.isAnalysisComplete).toBe(true);
      mod.runtimeKey = 'different';
      await session.open(file, cachedConfig);
      expect(session.cacheHit).toBe(false);
      await open(3);
      expect(session.isAnalysisComplete).toBe(false);
    } finally {
      await session.close();
      mod.runtimeKey = previous;
    }
  },
);

it.skipIf(!runtime || !native || !fixtures || !containers)(
  'opens selected objects with the same sections as their standalone native inputs',
  async () => {
    const session = await startSession();
    try {
      for (const [container, sources] of [
        ['samples.a', [resolve(fixtures!, 'tiny'), resolve(fixtures!, 'elf32')]],
        ['universal', [resolve(fixtures!, 'mac.o'), resolve(containers!, 'intel.o')]],
      ] as const) {
        const archive = Archive.open(FileBytes.of(Uint8Array.from(readFileSync(resolve(containers!, container)))), container)!;
        finish(archive.list());
        expect(archive.members).toHaveLength(2);
        for (const [index, source] of sources.entries()) {
          const { name } = archive.members[index];
          const data = whole(archive.content(index).unpack());
          expect(data).toEqual(Uint8Array.from(readFileSync(source)));
          const [expected] = reference(source, ['iSj']);
          await session.open({ name, data }, { noAnalysis: true, enableCache: false });
          expect(parseNativeJson(stripAnsi(await session.executeCommand('iSj')))).toEqual(
            parseNativeJson(expected),
          );
        }
      }
    } finally {
      await session.close();
    }
  },
);

parity(
  'checks resized images, mappings and saved undo against separate native inputs',
  async () => {
    const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { createContext } = await import('../contextStore');
    const dir = mkdtempSync(resolve(tmpdir(), 'rzweb-resize-'));
    const session = await startSession();
    const file = { name: 'raw.bin', data: Uint8Array.from(readFileSync(resolve(fixtures!, 'raw.bin'))) };
    const target = { arch: 'arm', bits: 32, base: 16384, bigEndian: false };
    const ctx = await createContext({ ...file, target });
    const open = () => session.open(file, { contextId: ctx.id, deferAnalysis: true });
    const check = async (length: number) => {
      const bytes = new Uint8Array(length);
      bytes.set(file.data.subarray(0, length));
      if (length > file.data.length) bytes.fill(171, file.data.length);
      expect(session.snapshot().imageSize).toBe(length);
      expect(await downloaded(session)).toEqual(bytes);
      const path = resolve(dir, file.name);
      writeFileSync(path, bytes);
      const reports = ['omlj', 'pxj ' + length + ' @ 16384'];
      const expected = reference(path, reports, [
        ...(session.snapshot().writeMode ? ['-w'] : []),
        '-n',
        '-a',
        'arm',
        '-b',
        '32',
        '-m',
        '16384',
        '-E',
        'little',
      ]);
      for (const [i, report] of reports.entries()) {
        expect(parseNativeJson(stripAnsi(await session.executeCommand(report)))).toEqual(
          parseNativeJson(expected[i]),
        );
      }
    };
    try {
      await open();
      expect(() => session.resizeFile(17)).toThrow('Unlock');
      session.setWriteMode(true);
      for (const n of [-1, 0, 1.5]) expect(() => session.resizeFile(n)).toThrow();
      expect(() => session.resizeFile(2 ** 34 + 1000, 171)).toThrow('A file can grow by up to 16 GiB at once with this fill byte. With 00 it can grow by more.');
      session.resizeFile(300, 171);
      await check(300);
      session.resizeFile(128);
      await check(128);
      expect(await session.checkpoint()).toBe(true);
      await open();
      await check(128);
      session.setWriteMode(true);
      session.replayEdit('undo');
      await check(300);
      session.replayEdit('undo');
      await check(256);
      session.replayEdit('redo');
      await check(300);
      session.replayEdit('redo');
      await check(128);
      expect(session.patchFile(127, 'fe').ok).toBe(true);
      expect(session.readMemory(16384 + 127, 1)).toEqual(Uint8Array.of(254));
      session.replayEdit('undo');
      await session.executeCommand('r 64');
      await check(64);
      session.replayEdit('undo');
      await check(128);
      await session.runScriptAndRefresh('r 96', 'rz');
      await check(96);
    } finally {
      await session.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

parity(
  'preserves ELF annotations, sections and exact export bytes after extending the file',
  async () => {
    const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { createContext, forkContext } = await import('../contextStore');
    const { readProject } = await import('../projectBundle');
    const dir = mkdtempSync(resolve(tmpdir(), 'rzweb-elf-'));
    const session = await startSession();
    const file = { name: 'tiny', data: Uint8Array.from(readFileSync(resolve(fixtures!, 'tiny'))) };
    const expected = new Uint8Array(file.data.length + 17);
    expected.set(file.data);
    const path = resolve(dir, file.name);
    writeFileSync(path, expected);
    const reports = ['iSj', 'iej'];
    const outputs = reference(path, reports);
    const ctx = await createContext(file);
    try {
      await session.open(file, { contextId: ctx.id, deferAnalysis: true });
      await session.executeCommand('f bookmark_one @ 0x401003');
      expect(await session.executeCommand('flj')).toContain('bookmark_one');
      session.setWriteMode(true);
      session.resizeFile(expected.length);
      await session.refreshResizedImage();
      expect(await session.checkpoint()).toBe(true);
      const fork = await forkContext(ctx.id);
      await session.open(file, { contextId: fork!.id, deferAnalysis: true });
      expect(await session.executeCommand('flj')).toContain('bookmark_one');
      expect((await readProject(await session.exportProject()))?.binary).toEqual(expected);
      for (const [i, report] of reports.entries()) {
        expect(parseNativeJson(stripAnsi(await session.executeCommand(report)))).toEqual(
          parseNativeJson(outputs[i]),
        );
      }
      session.setWriteMode(true);
      session.replayEdit('undo');
      expect(await downloaded(session)).toEqual(file.data);
    } finally {
      await session.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

withEngine('keeps what emulated code writes out of an unlocked file', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  const data = Uint8Array.from([0xc7, 5, 6, 0, 0, 0, 77, 0, 0, 0, 0xc3, ...Array(53).fill(0)]);
  await session.open({ name: 'store.bin', data, target: { arch: 'x86', bits: 64, bigEndian: false, base: '0x1000' } },
    { deferAnalysis: true, noAnalysis: true });
  session.setWriteMode(true);
  await session.executeCommand('af @ 0x1000');
  await session.executeCommand('aaft');
  expect(await downloaded(session)).toEqual(data);
});

it.skipIf(!older || !fixtures)('reads with an engine from before the session abi and keeps the file locked', async ({ onTestFinished }) => {
  const session = await startSession(older);
  onTestFinished(() => session.close());
  const data = fixture('tiny');
  await session.open({ name: 'tiny', data }, { deferAnalysis: true, analysisDepth: 1 });
  await session.startAnalysisJob();
  expect(await session.executeCommand('pd 1 @ main')).toContain('main');
  await session.editAnnotation({ kind: 'comment', address: '0x401106', value: 'kept' });
  expect(await session.executeCommand('CC. @ 0x401106')).toContain('kept');
  expect(() => session.setWriteMode(true)).toThrow('loses changed bytes');
  expect(await downloaded(session)).toEqual(data);
});

withEngine('says so when a command cannot change a locked file', async () => {
  const session = await startSession();
  try {
    const data = fixture('tiny');
    await session.open({ name: 'tiny', data }, { noAnalysis: true, enableCache: false });
    for (const command of ['wx 9090', 'w text', 'wao nop', 'wB 3', 'r 100', 'r+ 4', 'wen 2', 'wes 1']) {
      expect([command, (await session.executeCommandDetailed(command)).error]).toEqual([command, expect.stringMatching(/Unlock editing|not write/)]);
    }
    expect(await downloaded(session)).toEqual(data);
    await session.executeCommand('e io.cache=true');
    expect((await session.executeCommandDetailed('wx 9090')).error).toBeUndefined();
  } finally {
    await session.close();
  }
});

withEngine('keeps two files with the same name apart when one is mapped again, copied, restored and exported', async ({ onTestFinished }) => {
  const { createContext, forkContext, getArtifact, getContext, getRevision, listContextsForHash, listRevisionMeta } = await import('../contextStore');
  const { readProject } = await import('../projectBundle');
  const { startFrom } = await import('../../../../mcp/src/ownWork');
  const name = 'sample.bin';
  const high = '0xffff800000001000';
  const mapped = (second: string): RawTarget => ({ arch: 'x86', bits: 64, bigEndian: false, base: high,
    regions: [{ offset: 0, address: high, size: 128 }, { offset: 128, address: second, size: 128 }] });
  const elf = await createContext({ name, data: fixture('tiny') });
  const raw = await createContext({ name, data: Uint8Array.from({ length: 256 }, (_, i) => i), target: mapped('0x9000') });
  expect(elf.artifactHash).not.toBe(raw.artifactHash);
  const session = await startSession();
  onTestFinished(() => session.close());
  const open = async (id: string) => {
    await session.close();
    const { artifactHash, target } = (await getContext(id))!;
    await session.open({ name, data: (await getArtifact(artifactHash))!.data, target }, { contextId: id, deferAnalysis: true, enableCache: false });
  };
  const comment = async (address: string) => (await session.executeCommand('CC. @ ' + address)).trim();
  const byte = (address: string) => session.readMemory(address, 1)[0];

  await open(elf.id);
  await session.startAnalysisJob();
  const inside = (await session.executeCommand('s main;s')).trim();
  await session.editAnnotation({ kind: 'comment', address: inside, value: 'of the elf file' });
  const functions = await session.executeCommand('aflj');
  await open(raw.id);
  await session.editAnnotation({ kind: 'comment', address: '0x9004', value: 'of the raw file' });
  const [first] = await listRevisionMeta(raw.id);
  await session.editAnnotation({ kind: 'comment', address: high, value: 'later' });
  const { files, work } = session.ownWork([]);
  const target = mapped('0x20000');
  const again = await createContext({ name, data: { hash: raw.artifactHash, size: raw.fileSize }, target, ...startFrom(files, work, { target }) });

  await open(again.id);
  await session.startAnalysisJob();
  expect([await comment('0x20004'), await comment(high), await comment('0x9004'), byte('0x20004')]).toEqual(['of the raw file', 'later', '', 0x84]);
  const bundle = (await readProject(await session.exportProject()))!;
  expect([bundle.metadata!.target, bundle.binary!.length]).toEqual([target, 256]);
  const copy = (await forkContext(raw.id))!;
  for (const id of [raw.id, copy.id]) {
    await open(id);
    expect([await comment('0x9004'), await comment(high), byte('0x9004')]).toEqual(['of the raw file', 'later', 0x84]);
  }
  await open(raw.id);
  await session.importProject((await getRevision(first.id))!.rzdb, first.id);
  expect([await comment('0x9004'), await comment(high)]).toEqual(['of the raw file', '']);
  await open(elf.id);
  expect(await comment(inside)).toBe('of the elf file');
  expect(await session.executeCommand('aflj')).toBe(functions);
  const known = (await listContextsForHash(elf.artifactHash)).map(({ id }) => id);
  expect([elf, raw, again, copy].map(({ id }) => known.includes(id))).toEqual([true, false, false, false]);
});

withEngine('an address outside of the memory is in no section', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  // rizin takes a file offset for a section position.
  await session.open({ name: 'machintel.o', data: fixture('machintel.o') }, { deferAnalysis: true, enableCache: false });
  expect(session.describeAddress('0x288').section).toBeNull();
  expect(session.describeAddress('0x10').section).toEqual({ name: '0..__text', address: 0 });
});
