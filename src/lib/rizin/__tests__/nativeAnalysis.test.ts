import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { parseNativeJson } from '../nativeJson';
import { readProject } from '../projectBundle';
import { analysisStages } from '../../../../mcp/src/stages';
import { plainSignature, type FunctionEdit } from '../../../../mcp/src/analysisInspection';
import { hasPatch } from '../../../../mcp/src/runtimeManifest';
import { decodeInstructionComment, decodeMarkedText } from '../../../../mcp/src/annotation';
import { address64, type Address } from '../../../../mcp/src/location';
import { commandOf } from '../records';
import { containers, fixture, fixtures, native, parity, reference, runtime, startSession, withEngine } from './engine';

parity(
  'compares instruction operands, register metadata and analyst edits to the native function reports',
  async () => {
    const path = resolve(fixtures!, 'dwarf4');
    if (!readFileSync(path).length) throw new Error('Dwarf fixture empty.');
    const [f] = reference(path, ['aa;afij @ sym.area']);
    const nativeFunction = parseNativeJson(f)[0];
    const address = '0x' + nativeFunction.offset.toString(16);
    const session = await startSession();
    const { createContext } = await import('../contextStore');
    const file = { name: 'dwarf4', data: Uint8Array.from(readFileSync(path)) };
    const ctx = await createContext(file);
    try {
      await session.open(file, { contextId: ctx.id, deferAnalysis: true, analysisDepth: 1 });
      await session.startAnalysisJob();
      const commands = ['aa;aoj 1 @ ' + address, 'afij @ ' + address, 'tccj',
        'afvn factor a @ ' + address + ';afij @ ' + address,
        'afvt factor "unsigned int" @ ' + address + ';afij @ ' + address,
        'afs "unsigned int area(int x, unsigned long y)" @ ' + address + ';afij @ ' + address,
        'af- @ ' + address + ';afij @ ' + address,
        'af restored_area @ ' + address + ';afij @ ' + address];
      const [op, fn, cc, renamed, retyped, assigned, removed, created] = reference(path, commands,
        ['-e', 'scr.utf8=false']);
      expect(session.describeInstruction(address)?.record).toEqual(parseNativeJson(op)[0]);
      expect(session.describeFunction(address)?.record).toEqual(parseNativeJson(fn)[0]);
      expect(session.inspectType('convention', 'amd64').record).toEqual(
        parseNativeJson(cc).find((item: {name: string}) => item.name === 'amd64'));
      await expect(session.editFunction(address, { kind: 'rename-variable', name: 'a', next: 'factor' }))
        .resolves.toMatchObject({ changed: true, function: { record: parseNativeJson(renamed)[0] } });
      await expect(session.editFunction(address, { kind: 'variable-type', name: 'factor', type: 'unsigned int' }))
        .resolves.toMatchObject({ changed: true, function: { record: parseNativeJson(retyped)[0] } });
      await session.editFunction(address, { kind: 'prototype', name: 'area', returns: 'unsigned int',
        parameters: [{ name: 'x', type: 'int' }, { name: 'y', type: 'unsigned long' }] });
      expect(session.describeFunction(address)?.record).toEqual(parseNativeJson(assigned)[0]);
      await expect(session.editFunction(address, { kind: 'variable-type', name: 'x', type: 'no_such_type' }))
        .rejects.toThrow();
      expect(session.describeFunction(address)?.record).toEqual(parseNativeJson(assigned)[0]);
      const saved = await session.exportProject('raw');
      await session.editFunction(address, { kind: 'remove' });
      expect(parseNativeJson(removed)).toEqual([]);
      expect(session.describeFunction(address)).toBeNull();
      await session.editFunction(address, { kind: 'create', name: 'restored_area' });
      expect(session.describeFunction(address)?.record).toEqual(parseNativeJson(created)[0]);
      await session.importProject(saved);
      expect(session.describeFunction(address)?.record).toEqual(parseNativeJson(assigned)[0]);
    } finally {
      await session.close();
    }
  },
);

parity(
  'bounds function reanalysis and verifies decoder hints, data marks and recovered variables against native',
  async () => {
    const path = resolve(fixtures!, 'tiny');
    const file = { name: 'tiny', data: Uint8Array.from(readFileSync(path)) };
    const [report] = reference(path, ['aa;afij @ sym.inc']);
    const original = parseNativeJson(report)[0];
    const address = '0x' + original.offset.toString(16);
    const end = '0x' + (original.offset + 10).toString(16);
    const scope = ' @ ' + address;
    const [resized, blocks, withHint, hintedFunction, marks, recovered, cleared] = reference(path, [
      'aa;afva' + scope + ';afvn factor arg1' + scope +
        ';afu ' + end + scope + ';afij' + scope,
      'afbj' + scope,
      'ahs 3' + scope + ';ahb 16' + scope + ';ahl.j' + scope + ';e asm.bits=64',
      'afij' + scope + ';e asm.bits=64',
      'Cd 3' + scope + ';Cdlj;e asm.bits=64',
      'Cd- 3' + scope + ';e asm.bits=64;ahb-' + scope + ';e asm.bits=64;ahs-' + scope + ';afvlj' + scope,
      'ahl.j' + scope,
    ]);
    const session = await startSession();
    try {
      await session.open(file, { deferAnalysis: true, analysisDepth: 1 });
      await session.startAnalysisJob();
      await session.editFunction(address, { kind: 'rename-variable', name: 'arg1', next: 'factor' });
      await expect(session.editFunction(address, { kind: 'recover-variables' })).resolves.toMatchObject({
        function: { variables: expect.arrayContaining([{ name: 'factor', arg: true, type: 'int64_t',
          storage: { reg: 'rdi', type: 'reg' } }]) },
      });
      const result = await session.editFunction(address, { kind: 'resize', end });
      expect(result.function?.record).toEqual(parseNativeJson(resized)[0]);
      expect(result).toMatchObject({ delta: { beforeBytes: original.size, afterBytes: 10, beforeBlocks: 1, afterBlocks: 1 } });
      expect(parseNativeJson(await session.executeCommand('afbj' + scope))).toEqual(parseNativeJson(blocks));
      await expect(session.editFunction(address, { kind: 'resize', end: '0xffff800000000000' })).rejects.toThrow();
      expect(session.describeFunction(address)?.record).toEqual(parseNativeJson(resized)[0]);
      const checkVariable = (step: string) => expect(session.describeFunction(address)?.variables.find(v => v.name === 'factor')?.arg,
        'argument classification after ' + step).toBe(true);
      checkVariable('failed resize');
      await session.editInstruction(address, { kind: 'size', bytes: 3 });
      checkVariable('size hint');
      await session.editInstruction(address, { kind: 'bits', bits: 16 });
      expect(session.describeFunction(address)?.record).toEqual(parseNativeJson(hintedFunction)[0]);
      expect((await session.executeCommand('e asm.bits')).trim()).toBe('64');
      await expect(session.editInstruction(address, { kind: 'mark-data', bytes: 3 })).resolves.toMatchObject({
        overrides: {
          hint: parseNativeJson(withHint)[0],
          data: parseNativeJson(marks).filter((item: { offset: number }) => item.offset === original.offset),
        },
      });
      await expect(session.editInstruction(original.offset + 1, { kind: 'mark-data', bytes: 3 })).rejects.toThrow(/overlaps/);
      const saved = await session.exportProject('raw');
      const { overrides } = await session.editInstruction(address, { kind: 'clear-data' });
      expect(overrides.data).toEqual([]);
      await session.editInstruction(address, { kind: 'bits', bits: null });
      await session.editInstruction(address, { kind: 'size', bytes: null });
      expect(session.describeDecodeOverrides(address)).toEqual({ address, instruction: 'push rbp', hint: parseNativeJson(cleared)[0] ?? null, data: [], type: null });
      checkVariable('removing the overrides');
      expect(parseNativeJson(await session.executeCommand('afvlj' + scope))).toEqual(parseNativeJson(recovered));
      await session.close();
      await session.open(file, { deferAnalysis: true, noAnalysis: true }, saved);
      expect(session.describeDecodeOverrides(address).hint).toEqual(parseNativeJson(withHint)[0]);
      expect(session.describeDecodeOverrides(address).data).toHaveLength(1);
    } finally {
      await session.close();
    }
  },
);

parity(
  'imports layouts and prototypes, reads a mapped struct at zero and rolls back malformed headers',
  async ({ skip }) => {
    const manifest = JSON.parse(readFileSync(resolve(runtime!, 'manifest.json'), 'utf8'));
    if (!hasPatch(manifest, 'header-status')) skip();
    const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { createContext } = await import('../contextStore');
    const folder = mkdtempSync(resolve(tmpdir(), 'rzweb-type-test-'));
    const header = resolve(folder, 'types.h');
    const path = resolve(folder, 'data.bin');
    const source = [
      'enum RzWebColor { RZ_GREEN = 2, RZ_BLUE = 3 };',
      'struct RzWebPoint { int x; int y; enum RzWebColor c; };',
      'typedef struct RzWebPoint RzWebPt;',
      'struct RzWebPadded { char tag; int value; struct RzWebPoint at[2]; short end; };',
      'union RzWebEither { int whole; char bytes[8]; };',
      'int rz_fixture_add(RzWebPt *p, int factor);',
    ].join('\n') + '\n';
    const data = new Uint8Array(256);
    data.set([1, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0]);
    data.set(new Uint8Array(Int32Array.of(0x41, -2, 3, -4, 3, 5, 6, 2, 7).buffer), 0x40);
    const target = { arch: 'x86', bits: 64, bigEndian: false, base: 0 };
    const session = await startSession();
    try {
      writeFileSync(header, source);
      writeFileSync(path, data);
      const [nativeLayout, type, prototype, values, padded, either] = reference(path, [
        'to ' + header + ';tsj RzWebPoint', 'tj RzWebPt', 'tfj rz_fixture_add', 'tp RzWebPoint @ 0',
        'tsl RzWebPadded', 'tul RzWebEither',
      ], ['-n', '-a', 'x86', '-b', '64']);
      const file = { name: 'data.bin', data, target };
      const ctx = await createContext(file);
      await session.open(file, { contextId: ctx.id, deferAnalysis: true, noAnalysis: true });
      expect((await session.editType({ kind: 'import', source })).changed).toBe(true);
      expect(session.inspectType('type', 'RzWebPoint', 0)).toMatchObject({
        address: '0x0', members: parseNativeJson(nativeLayout),
      });
      for (const { name, value } of session.inspectType('type', 'RzWebPoint', 0).values!) expect(values).toMatch(new RegExp(name + ' = .*' + value));
      expect(session.inspectType('type', 'RzWebPt')).toMatchObject({
        record: parseNativeJson(type), target: 'struct RzWebPoint',
      });
      const layout = (name: string) => session.inspectType('type', name).layout!;
      expect(['struct RzWebPadded:', ...layout('RzWebPadded').map(({ name, type, size }) =>
        '\t' + name + ': ' + type + ' (size = ' + size + ')')].join('\n')).toBe(padded.replace(/, offset = \d+/g, ''));
      expect(layout('RzWebPadded').map(member => member.offset)).toEqual([0, 4, 8, 32]);
      expect(session.inspectType('type', 'RzWebPadded', 0x40)).toMatchObject({ size: 36, align: 4, offsets: 'alignment' });
      expect(session.inspectType('type', 'RzWebPadded', 0x40).values!.map(({ name, offset, value }) => [name, offset, value])).toEqual([
        ['tag', 0, '"A"'], ['value', 4, '-2'], ['at[0].x', 8, '3'], ['at[0].y', 12, '-4'], ['at[0].c', 16, 'RZ_BLUE'],
        ['at[1].x', 20, '5'], ['at[1].y', 24, '6'], ['at[1].c', 28, 'RZ_GREEN'], ['end', 32, '7'],
      ]);
      expect(['union RzWebEither:', ...layout('RzWebEither').map(({ name, type, size }) =>
        '\t' + name + ': ' + type + ' (size = ' + size + ')')].join('\n')).toBe(either);
      expect(session.inspectType('callable', 'rz_fixture_add').record).toEqual(parseNativeJson(prototype));
      const goodHead = session.snapshot().head;
      await expect(session.editType({ kind: 'import', source: 'struct RollbackSentinel { int x; };\nstruct { int ' }))
        .rejects.toThrow();
      expect(session.snapshot().head).toBe(goodHead);
      expect(await session.executeCommand('tj')).not.toContain('RollbackSentinel');
      const rename = { kind: 'rename', name: 'RzWebColor', next: 'PaletteColor' } as const;
      expect(await session.editType(rename)).toMatchObject({ changed: false, needsConfirm: true, types: ['RzWebPoint'] });
      expect(session.snapshot().head).toBe(goodHead);
      expect((await session.editType({ ...rename, confirm: true })).types).toEqual(['PaletteColor', 'RzWebColor', 'RzWebPoint']);
      expect(session.inspectType('type', 'RzWebPoint').members).toMatchObject({ members: { c: 'enum PaletteColor' } });
      const reopen = async () => {
        await session.close();
        await session.open(file, { contextId: ctx.id, deferAnalysis: true, noAnalysis: true });
      };
      await reopen();
      expect(session.inspectType('type', 'PaletteColor').members).toMatchObject({ values: { RZ_GREEN: 2 } });
      // nothing uses this one, so the project is not loaded again and keeps what the terminal opened.
      await session.executeCommand('on malloc://64 0x9000');
      expect((await session.editType({ kind: 'remove', name: 'RzWebEither' })).types).toEqual(['RzWebEither']);
      expect(await session.executeCommand('ol')).toContain('malloc://64');
      await session.executeCommand('s 0x10');
      expect((await session.editType({ kind: 'remove', name: 'PaletteColor', confirm: true })).types)
        .toEqual(['PaletteColor', 'RzWebPadded', 'RzWebPoint', 'RzWebPt']);
      expect(await session.executeCommand('s')).toBe('0x10\n');
      const left = session.inspectType('type', 'RzWebPoint', 0);
      expect(left.members).toMatchObject({ members: { c: 'unknown_t' } });
      await reopen();
      expect(session.inspectType('type', 'RzWebPoint', 0)).toEqual(left);
    } finally {
      await session.close();
      rmSync(folder, { recursive: true, force: true });
    }
  },
);

parity(
  'gives every block of split and nested functions to the owner native reports',
  async ({ onTestFinished }) => {
    const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const folder = mkdtempSync(resolve(tmpdir(), 'rzweb-blocks-test-'));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    // 0x1000 calls all others. 0x1020 also owns the block at 0x1010, and 0x1030 the one at 0x1050 behind 0x1040.
    const data = Uint8Array.from(['e81b000000e826000000e831000000c3', '31c0eb15', '85ff74ecb801000000c3', '83ff01741b31c0c3',
      'b80300000090c3', 'b802000000c3'].flatMap(row => [...Buffer.from(row.padEnd(32, 'c'), 'hex')]));
    const path = resolve(folder, 'blocks.bin');
    writeFileSync(path, data);
    const inside = ['0x1012', '0x1045', '0x1052'];
    const reports = reference(path, ['aaa;afij @ 0x1048', ...inside.map(address => 'afij @ ' + address)],
      ['-n', '-a', 'x86', '-b', '64', '-m', '0x1000']).map(report => parseNativeJson(report));
    expect(reports.shift()).toEqual([]);
    const session = await startSession();
    onTestFinished(() => session.close());
    await session.open({ name: 'blocks.bin', data, target: { arch: 'x86', bits: 64, bigEndian: false, base: 4096 } },
      { deferAnalysis: true, enableCache: false, analysisDepth: 2 });
    await session.startAnalysisJob();
    for (const [index, address] of inside.entries()) {
      const [owner] = reports[index];
      expect(session.describeFunction(address)?.record).toEqual(owner);
      expect(session.functionBriefing(address).summary.name).toBe(owner.name);
      expect(session.getXrefs(address, 'function').address).toBe(owner.offset);
      expect(session.getCallGraph(address, 'neighborhood').nodes[0]?.offset).toBe(owner.offset);
    }
    expect(session.getXrefs('0x1020').to.map(ref => [ref.from, ref.name])).toEqual([
      [0x1000, 'fcn.00001000'], [0x1012, 'fcn.00001020'],
    ]);
    expect(session.describeFunction('0x1048')).toBeNull();
    expect(session.getXrefs('0x1048', 'function').error).toBe('No analyzed function contains 0x1048.');
  },
);

withEngine('names references after a script deleted a function', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  // 0x1000 calls 0x1060 twelve times and 0x1070 once.
  const data = new Uint8Array(0x80).fill(0xcc);
  const view = new DataView(data.buffer);
  for (let at = 0; at < 65; at += 5) {
    data[at] = 0xe8;
    view.setInt32(at + 1, (at < 60 ? 0x60 : 0x70) - at - 5, true);
  }
  for (const at of [65, 0x60, 0x70]) data[at] = 0xc3;
  await session.open({ name: 'calls.bin', data, target: { arch: 'x86', bits: 64, bigEndian: false, base: 4096 } },
    { deferAnalysis: true, enableCache: false, analysisDepth: 2 });
  await session.startAnalysisJob();
  expect(session.listFunctions().total).toBe(3);
  expect(await session.runScript(
    'rz.cmd("af- @ 0x1070"); return rz.functionBriefing(0x1060).xrefs.to.map(ref => ref.name).join()', 'js',
  )).toEqual({ output: Array(12).fill('fcn.00001000').join() });
});

withEngine('does not open a file when a type database fails to load', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  const { FS } = (session as unknown as { module: { FS: { rename(from: string, to: string): void; chmod(path: string, mode: number): void } } }).module;
  const open = () => session.open({ name: 'tiny', data: fixture('tiny') }, { deferAnalysis: true, enableCache: false });
  const types = '/usr/local/share/rizin/types', database = types + '/types-linux.sdb';
  FS.chmod(types, 0o755);
  FS.rename(database, database + '.away');
  await expect(open().finally(() => FS.rename(database + '.away', database))).rejects.toThrow('types-linux');
  await open();
  expect((await session.startAnalysisJob())?.phase).toBe('idle');
});

parity('sets every calling convention that native sets, also those with a hyphen', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  for (const [name, custom] of [['ppc.o', 'ppc-32'], ['elf32', 'cdecl-thiscall-ms']]) {
    const path = resolve(fixtures!, name);
    const [list, functions] = reference(path, ['aa;tccj', 'aflj']);
    const names = parseNativeJson(list).map((row: { name: string }) => row.name) as string[];
    const at = '0x' + parseNativeJson(functions)[0].offset.toString(16);
    const used = reference(path, ['aa', ...names.map(convention => 'afc ' + convention + ' @ ' + at + ';afij @ ' + at)]).slice(1)
      .map(report => parseNativeJson(report)[0].calltype);
    expect(used).toContain(custom);
    await session.open({ name, data: fixture(name) }, { deferAnalysis: true, analysisDepth: 1, enableCache: false });
    await session.startAnalysisJob();
    for (const [i, convention] of names.entries()) {
      const edit = session.editFunction(at, { kind: 'convention', name: convention });
      if (used[i] === convention) expect((await edit).function?.record.calltype).toBe(convention);
      else await expect(edit).rejects.toThrow('did not apply');
    }
    for (const unknown of ['nope', custom + ' ', 'ms;af-']) {
      await expect(session.editFunction(at, { kind: 'convention', name: unknown })).rejects.toThrow('Unknown calling convention');
    }
    await session.close();
  }
});

parity('refuses to recover variables that would lose their debug information', async ({ onTestFinished }) => {
  const path = resolve(fixtures!, 'debug-pie');
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'debug-pie', data: fixture('debug-pie') }, { deferAnalysis: true, analysisDepth: 2, enableCache: false });
  await session.startAnalysisJob();
  const [functions, ...recovered] = reference(path, ['aaa;aflj', 'afva @ dbg.sum;afij @ dbg.sum', 'afva @ entry0;afij @ entry0']);
  const [lost, kept] = recovered.map(report => {
    const { regvars = [], stackvars = [] } = parseNativeJson(report)[0];
    return [...regvars, ...stackvars] as Array<{ name: string; arg: boolean }>;
  });
  const named = (name: string) => session.describeFunction(
    parseNativeJson(functions).find((fn: { name: string }) => fn.name === name).offset)!;
  // native turns the parameters into plain locals.
  expect(named('dbg.sum').variables.some(row => row.arg)).toBe(true);
  expect(lost.some(row => row.arg)).toBe(false);
  const before = named('dbg.sum');
  await expect(session.editFunction(before.address, { kind: 'recover-variables' })).rejects.toThrow('come from debug information');
  const kinds = (fn: typeof before) => fn.variables.map(row => [row.name, row.type, row.storage]);
  expect(kinds(named('dbg.sum'))).toEqual(kinds(before));
  expect(kept).toHaveLength(1);
  await expect(session.editFunction(named('entry0').address, { kind: 'recover-variables' }))
    .resolves.toMatchObject({ function: { variables: kept } });
});

parity('briefs a function with its variables and only the strings it refers to', async ({ onTestFinished }) => {
  const path = resolve(fixtures!, 'debug-pie');
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'debug-pie', data: Uint8Array.from(readFileSync(path)) },
    { deferAnalysis: true, enableCache: false, analysisDepth: 1 });
  await session.startAnalysisJob();
  // the code of the second function holds bytes that read as text.
  const expected = { '0x1170': [{ addr: 0x2004, string: 'value %d\n' }], '0x1139': [] };
  const reports = reference(path, ['aa', ...Object.keys(expected).map(address => 'afij @ ' + address)]).slice(1);
  Object.entries(expected).forEach(([address, strings], index) => {
    const [record] = parseNativeJson(reports[index]);
    expect(session.functionBriefing(address)).toMatchObject({
      prototype: record.signature, vars: [...record.regvars, ...record.stackvars], strings,
    });
  });
});

parity(
  'matches trace state across deep analysis and repeated isolated opens',
  async ({ skip }) => {
    const manifest = JSON.parse(readFileSync(resolve(runtime!, 'manifest.json'), 'utf8'));
    if (!hasPatch(manifest, 'trace-state')) skip();
    const session = await startSession();
    try {
      for (const name of ['mipsel.o', 'arm.o', 'a64.o', 'mipsel.o']) {
        const path = resolve(fixtures!, name);
        const [full, deep] = reference(path, ['aa;aaa;afbj', 'aaaa;afbj']).map(output => parseNativeJson(output));
        if (name === 'mipsel.o') expect(full[0].traced).toBe(false);
        const file = { name, data: Uint8Array.from(readFileSync(path)) };
        await session.open(file, { deferAnalysis: true, enableCache: false, analysisDepth: 2 });
        await session.startAnalysisJob();
        expect(parseNativeJson(await session.executeCommand('afbj'))).toEqual(full);
        await session.executeCommand('aaaa');
        expect(parseNativeJson(await session.executeCommand('afbj'))).toEqual(deep);
      }
    } finally {
      await session.close();
    }
  },
);

parity.each([
  { before: 'tiny', after: 'rebased', depth: 1 },
  { before: 'tiny', after: 'changed', depth: 1 },
  { before: 'debug-pie', after: 'edited', depth: 2 },
  { before: 'stripped', after: 'edited-stripped', depth: 2 },
])(
  'compares $before with $after like the native release',
  async ({ before, after, depth }) => {
    const { captureAnalysis, compareAnalysis, compareCode, unreadCode } = await import('../../../../mcp/src/semanticComparison');
    const { captureFunctions, compareFunctionEvidence } = await import('../../../../mcp/src/functionComparison');
    const session = await startSession();
    const engine = session as unknown as { annotationCommand: (command: string) => string };
    const run = engine.annotationCommand;
    const read = async (name: string) => {
      const file = resolve(fixtures!, name);
      await session.open({ name, data: Uint8Array.from(readFileSync(file)) },
        { analysisDepth: depth, deferAnalysis: true, enableCache: false });
      await session.startAnalysisJob();
      const answers = new Map<string, string>();
      engine.annotationCommand = command => {
        const output = run(command);
        answers.set(command, output);
        return output;
      };
      const seek = session.getCurrentAddress();
      const analysis = (await session.analysisSnapshot()).analysis!;
      const addresses = analysis.tables.functions.rows.map(row => address64(row.offset)!);
      const functions = (await session.analysisSnapshot(addresses)).functions!;
      engine.annotationCommand = run;
      expect(session.getCurrentAddress()).toBe(seek);
      // the native release answers the same commands, so the reports and
      // everything derived from them have to agree.
      const [, ...outputs] = reference(file, [analysisStages(depth).join(';'), ...answers.keys()]);
      [...answers.keys()].forEach((command, index) => answers.set(command, outputs[index]));
      const native = (command: string) => answers.get(command)!;
      expect(analysis).toEqual(captureAnalysis(native));
      expect(functions).toEqual(captureFunctions(native, addresses));
      return { analysis, code: new Map(addresses.map((address, index) => [address, functions[index]])) };
    };
    try {
      const baseline = await read(before);
      const current = await read(after);
      const { rows } = compareAnalysis(baseline.analysis, current.analysis);
      const unread = unreadCode(rows);
      const pick = (side: typeof baseline, addresses: Address[]) => addresses.map(address => side.code.get(String(address))!);
      const settled = compareCode(rows, pick(baseline, unread.baseline), pick(current, unread.current))
        .filter(row => row.table === 'functions');
      const row = (name: string) => settled.find(item => (item.current ?? item.baseline)!.name === name);
      expect(settled.some(item => item.code === 'not compared')).toBe(false);
      if (after === 'rebased') {
        // every function is the same one at another address.
        expect(settled.map(item => [item.current?.name, item.status])).toEqual(settled.map(item => [item.current?.name, 'moved']));
      } else if (after === 'changed') {
        expect(row('sym.inc')).toMatchObject({ status: 'changed', code: 'instructions' });
        expect(row('entry0')?.status).toBe('unchanged');
        const [left, right] = [baseline, current].map(side => side.code.get(row('sym.inc')!.current!.address!)!);
        if ('reason' in left || 'reason' in right) throw new Error('unread');
        expect(compareFunctionEvidence(left, right).rows.filter(item => item.status !== 'unchanged')).toMatchObject([
          { status: 'changed', baseline: { opcode: 'add eax, 0x01' }, current: { opcode: 'add eax, 0x02' } }]);
      } else if (after === 'edited') {
        expect(row('dbg.extra')?.status).toBe('added');
        expect(row('dbg.sum')?.status).toBe('moved');
        expect(row('dbg.other')?.status).toBe('moved');
        expect(row('dbg.main')).toMatchObject({ status: 'changed', changes: expect.arrayContaining(['size']) });
        expect(settled.filter(item => item.status === 'removed')).toEqual([]);
      } else {
        expect(row('fcn.0000114b')).toMatchObject({ status: 'moved', matchedBy: 'contents', baseline: { name: 'fcn.00001139' } });
        // nothing names main in a stripped file, so its new address stays an open question.
        expect(row('entry0')).toMatchObject({ status: 'changed', code: 'addresses' });
        expect(settled.filter(item => item.status !== 'unchanged')).toHaveLength(2);
      }
    } finally {
      await session.close();
    }
  },
);

it.skipIf(!runtime || !native || !containers)(
  'matches GNU debug links and reads exactly the native companion source lines',
  async () => {
    const { matchElfCompanion, readDebugRecords } = await import('../../../../mcp/src/elfCompanion');
    const { FileBytes } = await import('../../../../mcp/src/fileBytes');
    const matched = (program: Uint8Array, debug: Uint8Array) => matchElfCompanion(FileBytes.of(program), debug);
    const path = resolve(containers!, 'shapes.debug');
    const data = Uint8Array.from(readFileSync(path));
    const original = Uint8Array.from(readFileSync(resolve(containers!, 'shapes-stripped')));
    const other = Uint8Array.from(readFileSync(resolve(containers!, 'other.debug')));
    const match = matched(original, data);
    expect(match).toMatchObject({ source: 'GNU debug link', expectedName: 'shapes.debug' });
    expect(match.buildId).toMatch(/^[a-f0-9]+$/);
    expect(() => matched(original, other)).toThrow('build ID');
    expect(() => matched(original, data.subarray(0, 54))).toThrow();
    // a complete or compressed file of the same build is not the linked one, but has its build ID.
    const altered = data.slice();
    altered[altered.length - 1] ^= 1;
    expect(matched(original, altered)).toEqual({ ...match, source: 'GNU build ID' });
    const id = Buffer.from(match.buildId!, 'hex');
    const nameless = original.slice();
    nameless[Buffer.from(nameless).indexOf(id) - 8] = 5;
    expect(matched(nameless, data)).toEqual(match);
    expect(() => matched(nameless, altered)).toThrow('checksum');
    const [files, lines, symbols] = reference(path, ['ixfj', 'ixj', 'isj']);
    const session = await startSession();
    try {
      await session.open({ name: 'companion.elf', data }, { noAnalysis: true, enableCache: false });
      const output = new Map<string, string>();
      for (const table of ['ixfj', 'ixj', 'isj'] as const) output.set(commandOf(table), await session.executeCommand(commandOf(table)));
      const read = readDebugRecords(command => output.get(command)!, match);
      // native has only the last part of a path in its lines.
      const rows = (read.ixj as { file?: string }[]).map(({ file, ...line }) => file ? { ...line, file: file.replace(/^.*\//, '') } : line);
      expect({ ...read, ixj: rows }).toEqual({ ixfj: parseNativeJson(files), ixj: parseNativeJson(lines), isj: parseNativeJson(symbols) });
      expect(read.ixj.some(line => (line as { file?: string }).file === '/fixture/shapes.c')).toBe(true);
      expect(parseNativeJson(lines).some((line: {file: string}) => line.file === 'shapes.c')).toBe(true);
    } finally {
      await session.close();
    }
  },
);

parity(
  'finds native symbols, references and exact instruction addresses using one search model',
  async () => {
    const path = resolve(fixtures!, 'dwarf4');
    const session = await startSession();
    try {
      await session.open({ name: 'dwarf4', data: Uint8Array.from(readFileSync(path)) },
        { deferAnalysis: true, analysisDepth: 1, enableCache: false });
      await session.startAnalysisJob();
      const [symbols, functions] = reference(path, ['aa;isj', 'aflj']);
      const matches = parseNativeJson(symbols).filter((row: { name: string }) => row.name.includes('area'));
      const search = await session.searchRecords({ domain: 'symbols', query: 'area', caseSensitive: true });
      expect(search.total).toBe(matches.length);
      expect(search.hits.map(row => row.address)).toEqual(matches.map((row: { vaddr: number }) => '0x' + row.vaddr.toString(16)));
      const fn = parseNativeJson(functions).find((row: { name: string }) => row.name.endsWith('.area'));
      const address = '0x' + fn.offset.toString(16);
      const [ops, refs] = reference(path, ['aa;pdfj @ ' + address, 'axlj']);
      const before = session.getCurrentAddress();
      const opHits = await session.searchRecords({ domain: 'instructions', functionAddress: address, query: 'push' });
      expect(opHits.hits.map(row => row.address)).toEqual(parseNativeJson(ops).ops
        .filter((row: { disasm: string }) => row.disasm.includes('push'))
        .map((row: { offset: number }) => '0x' + row.offset.toString(16)));
      const incoming = parseNativeJson(refs).filter((row: {to: number}) => row.to === fn.offset);
      const refHits = await session.searchRecords({ domain: 'references', query: address, exact: true });
      expect(refHits.hits.filter(row => row.destination === address).map(row => row.address))
        .toEqual(incoming.map((row: {from: number}) => row.from).sort((a: number, b: number) => a - b).map((from: number) => '0x' + from.toString(16)));
      expect(session.getCurrentAddress()).toBe(before);
    } finally {
      await session.close();
    }
  },
);

withEngine('keeps every character of a comment', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  const { createContext } = await import('../contextStore');
  const file = { name: 'tiny', data: fixture('tiny') };
  await session.open(file, { contextId: (await createContext(file)).id, deferAnalysis: true });
  const address = '0x401106';
  const shown = async () => {
    const [row] = (await session.getFunctionDetails(address, true)).disasm as Array<{ comment?: string }>;
    return decodeInstructionComment(row.comment);
  };
  for (const value of ['\u251c\u2500\u2500 tree', 'bell \u0007, delete \u007f and next line \u0085', 'one\r\ntwo\tthree']) {
    expect(await session.editAnnotation({ kind: 'comment', address, value })).toMatchObject({ changed: true, value });
    expect(await shown()).toBe(value);
    expect((await session.searchRecords({ domain: 'comments', query: value })).hits.map(hit => hit.label)).toEqual([value]);
    const project = await readProject(await session.exportProject());
    await session.editAnnotation({ kind: 'comment', address, value: '' });
    await session.importProject(project!.rzdb);
    expect(await shown()).toBe(value);
  }
  const color = '\u001b[31mred\u001b[0m and \u001b[2K';
  expect(await session.editAnnotation({ kind: 'comment', address, value: color })).toMatchObject({ value: color });
  expect(await shown()).toBe(color);
});

withEngine('opens a prototype as rizin knows it and changes only what was edited', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  for (const [name, expected] of [
    ['dwarf4', { 'dbg.area': ['int', 'Point * a'], 'dbg.main': ['int'], entry0: ['void', 'int64_t arg3'] }],
    ['debug-pie', { 'dbg.sum': ['int', 'int n'], 'dbg.main': ['int', 'int n', 'char ** v'],
      'sym.imp.printf': ['int', 'const char * format'] }],
  ] as const) {
    await session.open({ name, data: fixture(name) }, { deferAnalysis: true, analysisDepth: 2 });
    await session.startAnalysisJob();
    for (const row of parseNativeJson(await session.executeCommand('aflj')) as { name: string; offset: number }[]) {
      const info = session.describeFunction(row.offset)!;
      const { returns, parameters } = info.prototype!;
      const wanted = (expected as Record<string, readonly string[]>)[row.name];
      if (wanted) expect([returns, ...parameters.map(item => item.type + ' ' + item.name)], row.name).toEqual(wanted);
      // the form sends back what it was given.
      const edit = { kind: 'prototype', returns, parameters } as const;
      expect(await session.editFunction(row.offset, edit), row.name).toEqual({ changed: false, function: info });
      const retyped = await session.editFunction(row.offset, { ...edit, returns: 'short' });
      expect(retyped.function, row.name).toMatchObject({ record: { name: row.name }, prototype: { returns: 'short', parameters } });
      const restored = await session.editFunction(row.offset, edit);
      expect(restored.function?.prototype, row.name).toEqual(info.prototype);
    }
    await session.close();
  }
});

withEngine('keeps callbacks, constant structures and open argument lists in a prototype', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'dwarf4', data: fixture('dwarf4') }, { deferAnalysis: true, analysisDepth: 2 });
  await session.startAnalysisJob();
  await session.editType({ kind: 'import', source: 'struct item { int size; };' });
  const area = session.describeFunction(parseNativeJson(await session.executeCommand('afij @ dbg.area'))[0].offset)!;
  const parameters = [
    { name: 'it', type: 'const struct item *' },
    { name: 'pick', type: 'int (*)(int a, char *text)' },
  ];
  const { function: edited } = await session.editFunction(area.address,
    { kind: 'prototype', returns: 'char *', parameters, variadic: true });
  expect(plainSignature(await session.executeCommand('afs @ dbg.area')))
    .toBe('char * dbg.area(const struct item *it, int (*pick)(int a, char *text), ...);');
  // a second edit starts from what the first one stored.
  await session.editFunction(area.address, { kind: 'prototype', ...edited!.prototype!, returns: 'int' });
  expect(plainSignature(await session.executeCommand('afs @ dbg.area')))
    .toBe('int dbg.area(const struct item *it, int (*pick)(int a, char *text), ...);');
  const callback = { returns: 'int (*)(char name)', parameters: [{ name: 'which', type: 'int' }] };
  expect((await session.editFunction(area.address, { kind: 'prototype', ...callback })).function?.prototype).toEqual(callback);
  expect(plainSignature(await session.executeCommand('afs @ dbg.area'))).toBe('int (*dbg.area(int which))(char name);');
  await expect(session.editFunction(area.address, { kind: 'prototype', returns: 'int', parameters: [], variadic: true }))
    .rejects.toThrow('needs a named one first');
  await expect(session.editFunction(area.address, { kind: 'prototype', returns: 'int',
    parameters: [{ name: 'a', type: 'int (*)(int); x' }] })).rejects.toThrow('Enter a named C type');
  await expect(session.editFunction(area.address, { kind: 'prototype', returns: 'int [4]', parameters: [] })).rejects.toThrow('A function returns no array');
});

// rizin forgets the void between the brackets.
withEngine('takes a callback without arguments for an argument, a variable and an address', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'debug-pie', data: fixture('debug-pie') }, { deferAnalysis: true, analysisDepth: 1 });
  await session.startAnalysisJob();
  const main = session.describeFunction(parseNativeJson(await session.executeCommand('afij @ main'))[0].offset)!;
  const prototype: FunctionEdit = { kind: 'prototype', returns: 'int', parameters: [{ name: 'done', type: 'void (*)(void)' }] };
  await session.editFunction(main.address, prototype);
  expect(plainSignature(await session.executeCommand('afs @ main'))).toMatch(/^int (?:dbg\.)?main\(void \(\*done\)\(\)\);$/);
  expect(await session.editFunction(main.address, prototype)).toMatchObject({ changed: false });
  const [local] = session.describeFunction(main.address)!.variables.filter(({ arg }) => !arg);
  const { function: edited } = await session.editFunction(main.address, { kind: 'variable-type', name: local.name, type: 'int (*)( void )' });
  expect(edited!.variables.find(({ name }) => name === local.name)!.type).toBe(`int (*${local.name})()`);
  const [{ vaddr }] = (parseNativeJson(await session.executeCommand('iSj')) as { name: string; vaddr: number }[]).filter(({ name }) => name === '.eh_frame');
  expect(await session.editTypedAddress('0x' + vaddr.toString(16), { kind: 'set', type: 'int (*)(void)', name: 'hook' }))
    .toMatchObject({ changed: true, after: { name: 'hook', type: 'int (*hook)()' } });
});

withEngine('keeps types, fields and signatures through a decoder hint and after reopening', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  const { createContext } = await import('../contextStore');
  const source = [
    'enum mode { FAST = 1, SLOW = 7 };',
    'struct ops { int (*open)(const char *path, int flags); int refs[3]; const struct ops *next; enum mode mode; };',
    'union word { struct ops *ops; unsigned char raw[8]; };',
    'typedef struct ops ops_t;',
  ].join('\n');
  // the c++ sample comes from programs.py.
  const cpp = existsSync(resolve(fixtures!, 'classes')) ? ['classes'] : [];
  for (const name of ['debug-pie', 'dwarf4', ...cpp]) {
    const file = { name, data: fixture(name) };
    const config = { contextId: (await createContext(file)).id, deferAnalysis: true, analysisDepth: 2 };
    await session.open(file, config);
    await session.startAnalysisJob();
    const named = async (fn: string) => parseNativeJson(await session.executeCommand('afij @ ' + fn))[0].offset as number;
    const [main, last] = [await named('dbg.main'), await named('sym._fini')];
    await session.editType({ kind: 'import', source });
    await session.editFunction(main, { kind: 'prototype', returns: 'union word *', variadic: true, parameters: [
      { name: 'ops', type: 'const struct ops *' }, { name: 'each', type: 'int (*)(ops_t *item, enum mode mode)' },
    ] });
    const byName = (a: { name: string }, b: { name: string }) => a.name < b.name ? -1 : 1;
    const types = async () => ({
      ...Object.fromEntries(await Promise.all(['tsj', 'tuj', 'tej', 'ttj', 'tfj'].map(async report =>
        [report, parseNativeJson(await session.executeCommand(report)).sort(byName)]))),
      fields: session.inspectType('type', 'ops').layout,
      values: session.inspectType('type', 'mode').members,
      main: session.describeFunction(main),
      shown: await session.executeCommand('afs @ ' + main),
    });
    const before = await types();
    expect(session.inspectType('type', 'ops').layout?.map(field => [field.name, field.offset])).toEqual([['open', 0], ['refs', 8], ['next', 24], ['mode', 32]]);
    expect(plainSignature(before.shown)).toBe('union word * dbg.main(const struct ops *ops, int (*each)(ops_t *item, enum mode mode), ...);');
    await session.editInstruction(last, { kind: 'bits', bits: 32 });
    // rizin switches its architecture to show this function.
    await session.getFunctionDetails(last);
    expect(await types(), name + ' after the hint').toEqual(before);
    const functions = await session.executeCommand('aflj');
    await session.close();
    await session.open(file, { ...config, noAnalysis: true });
    expect(await types(), name + ' after reopening').toEqual(before);
    expect(parseNativeJson(await session.executeCommand('aflj')), name + ' after reopening').toEqual(parseNativeJson(functions));
    await session.close();
  }
});

parity('gives everything that uses a type its new definition, as natively', async ({ onTestFinished }) => {
  const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { createContext } = await import('../contextStore');
  const folder = mkdtempSync(resolve(tmpdir(), 'rzweb-types-'));
  const session = await startSession();
  onTestFinished(async () => {
    await session.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const file = { name: 'dwarf4', data: fixture('dwarf4') };
  const config = { contextId: (await createContext(file)).id, deferAnalysis: true, analysisDepth: 1 };
  await session.open(file, config);
  await session.startAnalysisJob();
  const type = (name: string) => session.inspectType('type', name);
  const size = (name: string) => type(name).record.size;
  const before = type('point');
  expect([before.offsets, before.size]).toEqual(['debug information', 12]);

  // the same text again changes nothing, and the offsets stay the ones of the debug information.
  const same = { kind: 'replace', name: 'point', source: '// kept\n' + before.declaration, confirm: true } as const;
  expect((await session.editType(same)).changed).toBe(false);
  expect(type('point')).toEqual(before);
  // so does a header that has it next to something new.
  const more = await session.editType({ kind: 'import', source: before.declaration + 'struct corner { struct point at; };' });
  expect([more.types, type('point')]).toEqual([['corner'], before]);
  await session.editType({ kind: 'remove', name: 'corner' });

  const source = before.declaration!.replace('int y;', 'long y[2];');
  const users = await session.editType({ kind: 'replace', name: 'point', source });
  expect(users).toMatchObject({ changed: false, needsConfirm: true, types: ['Point'] });
  expect(type('point')).toEqual(before);
  await session.editType({ kind: 'replace', name: 'point', source, confirm: true });
  const header = resolve(folder, 'point.h');
  writeFileSync(header, source);
  const reports = ['tj point', 'tsj point', 'tj Point', 'avglj', 'afvlj @ sym.area'];
  const expected = reference(resolve(fixtures!, 'dwarf4'), ['aa;t- point;to ' + header, ...reports]).slice(1).map(parseNativeJson);
  const shown = async () => Promise.all(reports.map(async report => parseNativeJson(await session.executeCommand(report))));
  expect(await shown()).toEqual(expected);
  expect(size('point')).toBe(192);

  // rizin has no command for the size of an enum.
  const small = 'enum shape : uint8_t {\n\tdot = 0x3,\n\tround = 0x9\n};';
  await session.editType({ kind: 'replace', name: 'shape', source: small, confirm: true });
  expect([type('shape').declaration!.trim(), size('shape'), size('point')]).toEqual([small, 8, 168]);
  expect(type('point').layout!.map(({ name, offset, size }) => [name, offset, size])).toEqual([['x', 0, 4], ['y', 8, 16], ['shape', 24, 1]]);
  const edited = [type('shape'), type('point'), await shown()];
  await expect(session.editType({ kind: 'replace', name: 'shape', source: 'enum shape : nosuch { dot = 1 };', confirm: true })).rejects.toThrow('nosuch');
  expect([type('shape'), type('point'), await shown()]).toEqual(edited);
  await session.close();
  await session.open(file, { ...config, noAnalysis: true });
  expect([type('shape'), type('point'), await shown()]).toEqual(edited);
});

parity('shows a number in another form as natively, and members by their real offsets', async ({ onTestFinished }) => {
  const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { createContext } = await import('../contextStore');
  const folder = mkdtempSync(resolve(tmpdir(), 'rzweb-hints-'));
  const session = await startSession();
  onTestFinished(async () => {
    await session.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const source = [
    'enum color { RED = 1, GREEN = 2, BLUE = 4 };', 'struct point { int x; int y; };',
    'struct item { char tag; struct point at; enum color paint; const char *label; unsigned short codes[4]; };',
  ].join('\n');
  // mov dword [rax+0x0c], 2; mov eax, dword [rax+4]; movzx eax, word [rax+0x1c]; ret
  const data = Uint8Array.from('c7400c020000008b40040fb7401cc3'.match(/../g)!, byte => parseInt(byte, 16));
  const [path, header] = [resolve(folder, 'code.bin'), resolve(folder, 'types.h')];
  writeFileSync(path, data);
  writeFileSync(header, source);
  const texts = (rows: unknown) => (rows as { disasm: string }[]).map(row => row.disasm);
  const natively = (...commands: string[]) => reference(path, ['to ' + header, ...commands], ['-n', '-a', 'x86', '-b', '64'])
    .filter(report => report.startsWith('[')).map(parseNativeJson);

  const file = { name: 'code.bin', data, target: { arch: 'x86', bits: 64, bigEndian: false, base: 0 } };
  const config = { contextId: (await createContext(file)).id, deferAnalysis: true, noAnalysis: true };
  await session.open(file, config);
  await session.editType({ kind: 'import', source });
  const read = async (command: string) => parseNativeJson(await session.executeCommand(command));
  const shown = async () => texts(await read('pdj 3 @ 0'));
  const plain = await shown();
  const steps = [
    [7, { kind: 'member', name: 'point.y' }, 'aht point.y @ 7'],
    [0, { kind: 'enum', name: 'color', number: 1 }, 'ahie color 1 @ 0'],
    [0, { kind: 'number-base', base: 'binary', number: 1 }, 'ahie- @ 0;ahi b 1 @ 0'],
    [10, { kind: 'number-base', base: 'decimal' }, 'ahi 10 0 @ 10'],
  ] as const;
  const expected = natively(...steps.flatMap(([, , command]) => [command, 'pdj 3']), 'Cd 1 @ 14', 'ahlj', 'Cdlj');
  for (const [i, [at, edit]] of steps.entries()) {
    const { changed, overrides } = await session.editInstruction(at, edit);
    expect([changed, overrides.instruction]).toEqual([true, (await shown())[[0, 7, 10].indexOf(at)]]);
    expect(await shown()).toEqual(texts(expected[i]));
    expect((await session.editInstruction(at, edit)).changed).toBe(false);
  }
  await expect(session.editInstruction(14, { kind: 'number-base', base: 'octal' })).rejects.toThrow('shows no number');
  await session.editInstruction(14, { kind: 'mark-data', bytes: 1 });
  expect([await read('ahlj'), await read('Cdlj')]).toEqual(expected.slice(steps.length));

  // rizin places paint at 9 and codes at 21, because it leaves out the padding.
  await session.editInstruction(0, { kind: 'member', name: 'item' });
  await session.editInstruction(7, { kind: 'member', name: 'item' });
  await session.editInstruction(10, { kind: 'member', name: 'item.codes[2]' });
  const members = ['mov dword [rax+item.paint], 0x02', 'mov eax, dword [rax+item.at.x]', 'movzx eax, word [rax+item.codes[2]]'];
  expect(await shown()).toEqual(members);
  for (const [at, edit, reason] of [
    [0, { kind: 'enum', name: 'nosuch' }, 'no enum named nosuch'], [0, { kind: 'enum', name: 'color' }, 'color has no member for 0x0c'],
    [7, { kind: 'member', name: 'point.x' }, 'point.x does not fit the offset 0x04'], [7, { kind: 'member', name: 'nosuch.x' }, 'structure named nosuch'],
    [7, { kind: 'number-base', base: 'octal', number: 1 }, 'shows only 0x04'], [14, { kind: 'number-base', base: 'binary' }, 'the same way'],
  ] as const) {
    await expect(session.editInstruction(at, edit)).rejects.toThrow(reason);
    expect(await shown()).toEqual(members);
  }
  await session.close();
  await session.open(file, config);
  expect(await shown()).toEqual(members);
  for (const at of [0, 7, 10]) expect((await session.editInstruction(at, { kind: 'member', name: null })).changed).toBe(true);
  expect(await shown()).toEqual(plain);
  expect((await session.editInstruction(0, { kind: 'enum', name: null })).changed).toBe(false);
});

// a function in two parts with another one between them.
withEngine('removes a function without the notes of any other', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  const code = Uint8Array.from([
    0x85, 0xff, 0x74, 0x0a, 0x31, 0xc0, 0xc3, 0x90, // test edi, edi; jz 0x100e; xor eax, eax; ret; nop
    0xb8, 1, 0, 0, 0, 0xc3, // mov eax, 1; ret
    0xb8, 2, 0, 0, 0, 0xc3, // mov eax, 2; ret
  ]);
  await session.open({ name: 'parts', data: code, target: { arch: 'x86', bits: 64, bigEndian: false, base: '0x1000' } },
    { deferAnalysis: true, noAnalysis: true });
  await session.editFunction('0x1000', { kind: 'create', name: 'split' });
  await session.editFunction('0x1008', { kind: 'create', name: 'between' });
  expect(session.describeFunction('0x100e')?.record.name).toBe('split');
  for (const [address, value] of [['0x1004', 'inside'], ['0x1008', 'between'], ['0x100e', 'second part']])
    await session.editAnnotation({ kind: 'comment', address, value });
  for (const address of ['0x1004', '0x1008', '0x100e']) await session.executeCommand('Ct int @ ' + address);
  const comments = await session.executeCommand('CClj');
  const types = async () => parseNativeJson(await session.executeCommand('Ctlj')).map((mark: { offset: number }) => mark.offset);
  expect(await types()).toEqual([0x1000, 0x1004, 0x1008, 0x100e]);
  await session.editFunction('0x1000', { kind: 'remove' });
  expect(session.describeFunction('0x1000')).toBeNull();
  // rizin wrote these with the function.
  expect(await types()).toEqual([0x1008]);
  expect(session.describeFunction('0x1008')?.record.name).toBe('between');
  expect(await session.executeCommand('CClj')).toBe(comments);
});

it.each([['abc', 'abc'], ['gr\xc3\xb6\xc3\x9f', 'gr\u00f6\u00df'], ['caf\xe9', 'caf\xe9'], ['qpryv\xc3\x9d\xc3', 'qpryv\xdd'], ['', '']])(
  'reads the bytes %j of a marked string as %j', (bytes, text) => expect(decodeMarkedText(btoa(bytes))).toBe(text));
