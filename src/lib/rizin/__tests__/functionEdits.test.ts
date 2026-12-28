import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import { createContext } from '../contextStore';
import { parseNativeJson } from '../nativeJson';
import type { RizinModule } from '../RizinLoader';
import type { RizinSession } from '../rizinSession';
import { describeFunction, type InstructionEdit } from '../../../../mcp/src/analysisInspection';
import { compareFunctionEvidence, type FunctionEvidence } from '../../../../mcp/src/functionComparison';
import { address64 } from '../../../../mcp/src/location';
import { compareAnalysis } from '../../../../mcp/src/semanticComparison';
import { fixture, fixtures, later, parity, reference, startSession, withEngine } from './engine';

const calls = '554889e54883ec10897dfc8b7dfce81500000089c7e829000000554889e5eb02112274039090c3c3'
  + '554889e5897dfc837dfc057e07b8010000005dc3b8020000005dc3b83c0000000f05f4b807000000c3';
// lea rax, [0x1014]; add rax, 0; jmp rax; three bytes of data; mov eax, 60; syscall; ret
const indirect = '554889e5488d05090000004883c000ffe0112233b83c0000000f05c3';

// rizin also creates callees, so start comes last.
const names = { '0x1043': 'leave', '0x1028': 'check', '0x104b': 'tail', '0x1000': 'start' };
const defined = Object.entries(names).map(([address, name]) => 'af ' + name + ' @ ' + address);

function sample(hex: string) {
  const folder = mkdtempSync(join(tmpdir(), 'rzweb-edits-'));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, 'code.bin');
  const data = Uint8Array.from(Buffer.from(hex, 'hex'));
  writeFileSync(path, data);
  const native = (reports: string[]) => reference(path, reports, ['-n', '-a', 'x86', '-b', '64', '-m', '0x1000']);
  return { native, file: { name: 'code.bin', data, target: { arch: 'x86', bits: 64, bigEndian: false, base: '0x1000' } } as const };
}

async function recorded(file: Parameters<RizinSession['open']>[0] & { data: Uint8Array }, config: Parameters<RizinSession['open']>[1] = { noAnalysis: true }) {
  const session = await startSession();
  onTestFinished(() => session.close());
  const { id } = await createContext(file);
  await session.open(file, { contextId: id, deferAnalysis: true, ...config });
  const send = session['annotationCommand'];
  const sent: string[] = [];
  session['annotationCommand'] = command => {
    if (/^(?:af |af[bu]|af-|afs "|tn|ax-|aar|ah[boscx-]|e asm)/.test(command) && !/^(?:afbj|e asm\.bits$)/.test(command)) sent.push(command);
    return send(command);
  };
  return { session, sent };
}

const parsed = ([blocks, refs]: string[]) => ({ blocks: parseNativeJson(blocks), refs: parseNativeJson(refs) });
const shape = async (session: RizinSession, address: string) =>
  parsed(await Promise.all(shapes(address).map(report => session.executeCommand(report))));
const startOf = async (session: RizinSession, name: string) => address64(
  parseNativeJson(await session.executeCommand('aflj')).find((fn: { name: string }) => fn.name === name)?.offset);
const shapes = (address: string) => ['afbj @ ' + address, 'axlj'];

test('reads an unknown return type from both forms of the engine', () => {
  const returns = [{}, { ret: '' }, { ret: 'int' }].map(known => {
    const answers: Record<string, string> = {
      'e asm.bits': '64', 'afij @ 0x1000': '[{"offset":4096,"name":"sym.Item"}]', 'afbj @ 0x1000': '[]',
      tfj: JSON.stringify({ name: 'sym.Item', ...known, args: [] }),
    };
    return describeFunction(command => answers[command] ?? answers[command.split(' ')[0]] ?? '', '0x1000')?.prototype?.returns;
  });
  expect(returns).toEqual(['void', 'void', 'int']);
});

parity('moves the end of a function in both directions', async () => {
  const { native, file } = sample(calls);
  const { session, sent } = await recorded(file);
  for (const [address, name] of Object.entries(names)) await session.editFunction(address, { kind: 'create', name });
  await session.editAnnotation({ kind: 'comment', address: '0x1015', value: 'never comes back' });
  const found = await shape(session, '0x1000');
  expect(found).toEqual(parsed(native([...defined, ...shapes('0x1000')]).slice(-2)));

  const cut = await session.editFunction('0x1000', { kind: 'resize', end: '0x101a' });
  expect(cut).toMatchObject({ changed: true, delta: { beforeBlocks: 4, afterBlocks: 1, beforeBytes: 40, afterBytes: 26 } });
  const short = await shape(session, '0x1000');
  expect(short.refs.map((ref: { from: number }) => ref.from)).toEqual([0x100e, 0x1015]);
  expect(short).toEqual(parsed(native([...sent, ...shapes('0x1000')]).slice(-2)));

  const grown = await session.editFunction('0x1000', { kind: 'resize', end: '0x1028' });
  expect(grown).toMatchObject({ changed: true, delta: { beforeBlocks: 1, afterBlocks: 4, beforeBytes: 26, afterBytes: 40 } });
  expect(await shape(session, '0x1000')).toEqual(found);
  expect(parsed(native([...sent, ...shapes('0x1000')]).slice(-2))).toEqual(found);
  expect(await session.editFunction('0x1000', { kind: 'resize', end: '0x1028' })).toMatchObject({ changed: false });

  const before = await session.executeCommand('aflj');
  await expect(session.editFunction('0x1000', { kind: 'resize', end: '0x1029' })).rejects.toThrow('start of another function');
  await expect(session.editFunction('0x1028', { kind: 'resize', end: '0x1044' })).rejects.toThrow('start of another function');
  await session.editFunction('0x1000', { kind: 'resize', end: '0x101a' });
  await expect(session.editFunction('0x1000', { kind: 'resize', end: '0x101c' })).rejects.toThrow('There is no whole instruction at 0x101b.');
  await session.editInstruction('0x101a', { kind: 'mark-data', bytes: 14 });
  await expect(session.editFunction('0x1000', { kind: 'resize', end: '0x1028' })).rejects.toThrow('0x101a is marked as data.');
  expect(await shape(session, '0x1000')).toEqual(short);
  await session.editInstruction('0x101a', { kind: 'clear-data' });
  await session.editFunction('0x1000', { kind: 'resize', end: '0x1028' });
  expect(await session.executeCommand('aflj')).toBe(before);
  expect((await session.executeCommand('CC. @ 0x1015')).trim()).toBe('never comes back');
});

parity('moves the end of a function on arm, thumb, aarch64 and mips', async () => {
  // af counts mips delay slot instructions twice.
  const counted = ({ blocks, refs }: ReturnType<typeof parsed>) => ({ refs, blocks: blocks.map((block: object) => ({ ...block, ninstr: 0 })) });
  for (const [name, bytes] of [['arm.o', 12], ['thumb.o', 8], ['a64.o', 12], ['mips.o', 4]] as const) {
    const { session, sent } = await recorded({ name, data: fixture(name) }, { analysisDepth: 1 });
    await session.startAnalysisJob();
    // rizin reads calls in mips.o as branches, so main holds other starts.
    const address = (await startOf(session, name === 'mips.o' ? 'sym.inc' : 'sym.main'))!;
    const found = await shape(session, address);
    const native = () => {
      const answer = parsed(reference(resolve(fixtures!, name), ['aa', ...sent, ...shapes(address)]).slice(-2));
      // native writes a wrong address here (only a linker builds the table). the page keeps the file's value.
      if (name === 'a64.o') answer.refs = [...answer.refs, { from: 0x8000178, to: 0x8000000, type: 'DATA' }].sort((a, b) => a.from - b.from);
      return answer;
    };
    expect(found, name).toEqual(native());
    const full = session.describeFunction(address);
    await session.editAnnotation({ kind: 'comment', address, value: 'the start' });
    const end = Number(address) + bytes;
    const cut = await session.editFunction(address, { kind: 'resize', end: '0x' + end.toString(16) });
    expect(cut, name).toMatchObject({ changed: true, function: { record: { maxbound: end } } });
    const short = await shape(session, address);
    expect(short.refs.every((ref: { from: number }) => ref.from < end || !(ref.from < Number(full!.record.maxbound))), name).toBe(true);
    expect(short, name).toEqual(native());
    await session.editFunction(address, { kind: 'resize', end: full!.record.maxbound! });
    expect(counted(await shape(session, address)), name).toEqual(counted(found));
    expect(counted(native()), name).toEqual(counted(found));
    await session.editFunction(address, { kind: 'reanalyze' });
    await session.editFunction(address, { kind: 'resize', end: '0x' + end.toString(16) });
    expect(await shape(session, address), name).toEqual(short);
    await session.editFunction(address, { kind: 'reanalyze' });
    expect(await shape(session, address), name).toEqual(found);
    expect((await session.executeCommand('CC. @ ' + address)).trim()).toBe('the start');
    await session.close();
  }
});

parity('takes the code after a call that never returns out of the caller', async () => {
  const { native, file } = sample(calls);
  const { session, sent } = await recorded(file);
  for (const [address, name] of Object.entries(names)) await session.editFunction(address, { kind: 'create', name });
  const found = await shape(session, '0x1000');
  const before = await session.executeCommand('aflj');
  sent.length = 0;
  expect(await session.editFunction('0x1043', { kind: 'no-return', value: true })).toMatchObject({
    changed: true, function: { record: { name: 'leave', noreturn: true } } });
  expect(await session.editFunction('0x1043', { kind: 'no-return', value: true })).toMatchObject({ changed: false });
  const [record, ...rest] = native([...defined, ...sent, 'afij @ 0x1000', ...shapes('0x1000')]).slice(-3);
  const marked = await shape(session, '0x1000');
  expect(marked).toEqual(parsed(rest));
  expect(marked.blocks).toHaveLength(1);
  expect(session.describeFunction('0x1000')?.record).toEqual(parseNativeJson(record)[0]);
  expect(session.describeFunction('0x1000')?.record).toMatchObject({ size: 26, noreturn: true });

  await session.editFunction('0x1043', { kind: 'prototype', name: 'leave', returns: 'void', parameters: [] });
  await session.editFunction('0x1000', { kind: 'reanalyze' });
  const saved = await session.exportProject('raw');
  await session.importProject(saved);
  expect(session.describeFunction('0x1043')?.record.noreturn).toBe(true);
  expect(await shape(session, '0x1000')).toEqual(marked);

  expect(await session.editFunction('0x1043', { kind: 'no-return', value: false })).toMatchObject({ changed: true });
  expect(await shape(session, '0x1000')).toEqual(found);
  expect(await session.executeCommand('aflj')).toBe(before);

  // afs alone drops the no-return mark.
  await session.editFunction('0x1043', { kind: 'no-return', value: true });
  expect(await session.editFunction('0x1043', { kind: 'prototype', name: 'leave', returns: 'void', parameters: [{ name: 'code', type: 'int' }] }))
    .toMatchObject({ changed: true, function: { record: { noreturn: true } } });
});

parity('names every argument of a function from the first answer on', async () => {
  // mov rax, rdi; add rax, rsi; add rax, r8; add rax, [rsp+8]; add rax, [rsp+16]; ret
  const { native, file } = sample('4889f84801f04c01c04803442408' + '4803442410c3');
  const { session } = await recorded(file);
  await session.executeCommand('af sum @ 0x1000');
  const first = session.describeFunction('0x1000')!;
  expect(first.prototype?.parameters.map(({ name }) => name)).toEqual(['arg1', 'arg2', 'arg5', 'arg_8h', 'arg_10h']);
  expect(session.describeFunction('0x1000')).toEqual(first);
  const later = native(['af sum @ 0x1000', ...Array(16).fill('afs @ 0x1000'), 'afij @ 0x1000']).at(-1)!;
  expect(first.record).toEqual(parseNativeJson(later)[0]);
});

parity('reads the code of a function that is created again', async () => {
  const { session } = await recorded({ name: 'a64.o', data: fixture('a64.o') });
  const native = parsed(reference(resolve(fixtures!, 'a64.o'), ['tn sym.inc;af inc @ sym.inc;af begin @ sym.main', ...shapes('sym.main')]).slice(-2));
  const [inc, main] = ['0x8000040', '0x8000048'];
  await session.editFunction(inc, { kind: 'create', name: 'inc' });
  const { function: whole } = await session.editFunction(main, { kind: 'create', name: 'begin' });
  await session.editFunction(main, { kind: 'remove' });
  await session.editFunction(inc, { kind: 'no-return', value: true });
  const { function: short } = await session.editFunction(main, { kind: 'create', name: 'begin' });
  expect(short!.record.size).toBeLessThan(whole!.record.size);
  expect(await shape(session, main)).toEqual(native);
});

parity('builds a function again and keeps what was written about it', async () => {
  const { native, file } = sample(calls);
  const { session, sent } = await recorded(file);
  for (const [address, name] of Object.entries(names)) await session.editFunction(address, { kind: 'create', name });
  const [variable] = session.describeFunction('0x1028')!.variables.filter(item => !item.arg);
  await session.editFunction('0x1028', { kind: 'prototype', name: 'check', returns: 'int', parameters: [{ name: 'count', type: 'unsigned int' }] });
  await session.editFunction('0x1028', { kind: 'rename-variable', name: variable.name, next: 'copy' });
  await session.editFunction('0x1028', { kind: 'variable-type', name: 'copy', type: 'unsigned int' });
  await session.editFunction('0x1028', { kind: 'convention', name: 'ms' });
  await session.editAnnotation({ kind: 'comment', address: '0x1033', value: 'compares the copy' });
  const edited = session.describeFunction('0x1028');
  expect(edited?.blocks).toHaveLength(3);
  expect(await session.editFunction('0x1028', { kind: 'reanalyze' })).toMatchObject({ changed: false });
  expect(session.describeFunction('0x1028')).toEqual(edited);

  session.setWriteMode(true);
  await session.executeCommand('wx 9090 @ 0x1033');
  sent.length = 0;
  const { function: patched } = await session.editFunction('0x1028', { kind: 'reanalyze' });
  const [, , , , , ...rest] = native([...defined, 'e io.cache=true;wx 9090 @ 0x1033', ...sent, ...shapes('0x1028')]);
  expect(await shape(session, '0x1028')).toEqual(parsed(rest.slice(-2)));
  expect(patched).toMatchObject({ blocks: [{ address: '0x1028', size: 20 }], signature: 'int check(unsigned int count);',
    record: { name: 'check', calltype: 'ms' }, variables: expect.arrayContaining([expect.objectContaining({ name: 'copy', type: 'unsigned int' })]) });
  expect((await session.executeCommand('CC. @ 0x1033')).trim()).toBe('compares the copy');
});

withEngine('keeps the debug information of a function that is built again', async () => {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'debug-pie', data: fixture('debug-pie') }, { deferAnalysis: true, analysisDepth: 2 });
  await session.startAnalysisJob();
  for (const name of ['dbg.sum', 'dbg.main']) {
    const address = (await startOf(session, name))!;
    const before = session.describeFunction(address);
    const listing = await session.executeCommand('pdf @ ' + address);
    await session.editFunction(address, { kind: 'reanalyze' });
    expect(session.describeFunction(address), name).toEqual(before);
    expect(await session.executeCommand('pdf @ ' + address), name).toBe(listing);
  }
});

parity('adds and removes single blocks', async () => {
  const { native, file } = sample(calls);
  const { session, sent } = await recorded(file);
  for (const [address, name] of Object.entries(names)) await session.editFunction(address, { kind: 'create', name });
  const found = await shape(session, '0x1000');
  const removed = await session.editFunction('0x1000', { kind: 'remove-block', address: '0x1022' });
  expect(removed).toMatchObject({ changed: true, delta: { beforeBlocks: 4, afterBlocks: 3 } });
  expect(removed.function?.blocks.map(block => block.address)).toEqual(['0x1000', '0x1024', '0x1027']);
  expect(await shape(session, '0x1000')).toEqual(parsed(native([...sent, ...shapes('0x1000')]).slice(-2)));
  await session.editFunction('0x1000', { kind: 'add-block', address: '0x1022', size: 2 });
  expect(await shape(session, '0x1000')).toEqual(found);
  expect(parsed(native([...sent, ...shapes('0x1000')]).slice(-2))).toEqual(found);
  await session.editFunction('0x1000', { kind: 'remove-block', address: '0x1024' });
  await session.editFunction('0x1000', { kind: 'add-block', address: '0x1024', size: 3, jump: '0x1000' });
  expect(session.describeFunction('0x1000')?.blocks[2]).toEqual({ address: '0x1024', size: 3, jump: '0x1000' });

  const before = await shape(session, '0x1000');
  for (const [edit, message] of [
    [{ kind: 'remove-block', address: '0x1000' }, 'A function needs its first block.'],
    [{ kind: 'remove-block', address: 'zzz' }, '"zzz" is not an address such as 0x1000.'],
    [{ kind: 'add-block', address: '40102g', size: 2 }, '"40102g" is not an address such as 0x1000.'],
    [{ kind: 'resize', end: 'main' }, '"main" is not an address such as 0x1000.'],
    [{ kind: 'remove-block', address: '0x1028' }, 'No block of this function starts at 0x1028.'],
    [{ kind: 'add-block', address: '0x1022', size: 2 }, 'These bytes overlap the block at 0x1022.'],
    [{ kind: 'add-block', address: '0x1050', size: 0 }, 'Use a range of 1 to 65,536 bytes.'],
    [{ kind: 'add-block', address: '0x9000', size: 4 }, /executable mappings/],
  ] as const) await expect(session.editFunction('0x1000', edit)).rejects.toThrow(message);
  expect(await shape(session, '0x1000')).toEqual(before);
  await session.importProject(await session.exportProject('raw'));
  expect(await shape(session, '0x1000')).toEqual(before);
});

withEngine('a project that was saved or restored leaves no file in the memory of the engine', async () => {
  const { session } = await recorded(sample(calls).file);
  const { module, workDir } = session as unknown as { module: RizinModule; workDir: string };
  const files = () => module.FS.readdir(workDir).filter(name => name.endsWith('.rzdb'));
  const project = await session.exportProject('raw');
  expect(files()).toEqual([]);
  await session.importProject(project);
  expect(files()).toEqual([]);
});

parity('follows an indirect jump to the target from a hint', async () => {
  const { native, file } = sample(indirect);
  const { session, sent } = await recorded(file);
  await session.editFunction('0x1000', { kind: 'create', name: 'start' });
  const found = await shape(session, '0x1000');
  expect(found.blocks).toHaveLength(1);
  const { overrides } = await session.editInstruction('0x100f', { kind: 'target', target: { type: 'jump', address: '0x1014' } });
  const [hint, ...rest] = native([...sent, 'ahl.j @ 0x100f', ...shapes('0x1000')]).slice(-3);
  expect(overrides.hint).toEqual(parseNativeJson(hint)[0]);
  const followed = await shape(session, '0x1000');
  expect(followed).toEqual(parsed(rest));
  expect(followed.blocks.map((block: { addr: number; jump?: number }) => [block.addr, block.jump])).toEqual([[0x1000, 0x1014], [0x1014, undefined]]);
  expect(await session.editInstruction('0x100f', { kind: 'target', target: { type: 'jump', address: '0x1014' } })).toMatchObject({ changed: false });
  await expect(session.editInstruction('0x100f', { kind: 'target', target: { type: 'jump', address: '0x9000' } })).rejects.toThrow(/executable mappings/);
  await session.importProject(await session.exportProject('raw'));
  expect(session.describeDecodeOverrides('0x100f').hint).toMatchObject({ type: 'jmp', jump: 0x1014 });
  await session.editInstruction('0x100f', { kind: 'target', target: null });
  expect(await shape(session, '0x1000')).toEqual(found);
  expect(session.describeDecodeOverrides('0x100f').hint?.jump).toBeUndefined();
});

withEngine('a target inside of marked data is code from then on', async () => {
  const { session } = await recorded(sample(indirect).file);
  await session.editFunction('0x1000', { kind: 'create', name: 'start' });
  const pairs = (rows: { addr?: number; offset?: number; size: number }[]) => rows.map(({ addr, offset, size }) => [addr ?? offset, size]);
  for (const [marked, left] of [[0x1014, []], [0x1011, [[0x1011, 3]]]] as const) {
    await session.editInstruction('0x' + marked.toString(16), { kind: 'mark-data', bytes: 0x101c - marked });
    await session.editInstruction('0x100f', { kind: 'target', target: { type: 'jump', address: '0x1014' } });
    expect(pairs((await shape(session, '0x1000')).blocks)).toEqual([[0x1000, 17], [0x1014, 8]]);
    expect(pairs(parseNativeJson(await session.executeCommand('Cdlj') || '[]'))).toEqual(left);
    await session.editInstruction('0x100f', { kind: 'target', target: null });
  }
});

parity('a corrected function stays corrected in a deep analysis, and a comparison names exactly what changed', async () => {
  const { native, file } = sample(calls);
  const { session, sent } = await recorded(file);
  const read = async () => {
    const [{ analysis }, { functions }] = [await session.analysisSnapshot(), await session.analysisSnapshot(['0x1000'])];
    return { analysis: analysis!, start: functions![0] as FunctionEvidence };
  };
  const compare = (a: Awaited<ReturnType<typeof read>>, b: typeof a) => ({
    rows: compareAnalysis(a.analysis, b.analysis).rows.filter(row => row.status !== 'unchanged')
      .map(row => [row.table, row.status, (row.baseline ?? row.current)!.name, ...(row.changes ?? [])].join(' ')),
    blocks: compareFunctionEvidence(a.start, b.start).blocks.filter(row => row.status !== 'unchanged')
      .map(row => [row.status, (row.baseline ?? row.current)!.address, ...(row.changes ?? [])].join(' ')),
  });
  await session.startAnalysisJob({ depth: 1 });
  await session.editAnnotation({ kind: 'comment', address: '0x1015', value: 'never comes back' });
  const before = await read();
  expect(before.start.blocks.map(block => block.address)).toEqual(['0x1000', '0x1022', '0x1024', '0x1027']);

  // rizin misses that the last call never returns and takes 14 more bytes as code.
  const cut = await session.editFunction('0x1000', { kind: 'resize', end: '0x101a' });
  expect(cut.delta).toEqual({ beforeBytes: 40, afterBytes: 26, beforeBlocks: 4, afterBlocks: 1,
    beforeFunctions: 3, afterFunctions: 3, beforeReferences: 3, afterReferences: 2 });
  await session.editInstruction('0x101a', { kind: 'mark-data', bytes: 14 });
  await session.editInstruction('0x1035', { kind: 'number-base', base: 'binary' });
  await session.flags('*', { kind: 'add', name: 'banner', address: '0x1030', size: 4 });
  const expected = {
    rows: ['functions changed fcn.00001000 size nbbs edges', 'references removed CODE fcn.00001000+0x1e \u2192 fcn.00001000+0x22',
      'flags added banner', 'hints added Number as binary', 'marks added Data'],
    blocks: ['changed 0x1000 jump size', 'removed 0x1022', 'removed 0x1024', 'removed 0x1027'],
  };
  expect(compare(before, await read())).toEqual(expected);
  expect((await session.startAnalysisJob({ depth: 3 }))!.message).toMatch(/^Analysis complete\. 3 functions, 2 references, /);
  // rizin 0.10 infers a narrower argument type.
  expect(compare(before, await read())).toEqual(!later ? expected : { ...expected, rows: ['functions changed fcn.00001028 signature',
    'functions changed fcn.00001000 size nbbs edges signature', 'variables changed fcn.00001028: arg1 type', ...expected.rows.slice(1)] });
  expect(await session.executeCommand('CC. @ 0x1015')).toBe('never comes back\n');
  // native also decodes the marked bytes and finds the jump again.
  const kept = parsed(native(['aa', ...sent, 'Cd 14 @ 0x101a', 'aaa', 'aaaa', ...shapes('0x1000')]).slice(-2));
  expect(await shape(session, '0x1000')).toEqual({ ...kept, refs: kept.refs.filter((ref: { from: number }) => ref.from !== 0x101e) });
  expect(kept.refs).toHaveLength(3);
});

withEngine('bytes marked as data or a record have no jumps in later runs', async () => {
  const { session } = await recorded(sample(calls).file);
  const jumps = async () => parseNativeJson(await session.executeCommand('axlj')).map((ref: { from: number }) => ref.from);
  await session.startAnalysisJob({ depth: 1 });
  await session.editFunction('0x1000', { kind: 'resize', end: '0x101a' });
  const marks: InstructionEdit[] = [{ kind: 'mark-data', bytes: 14 }, { kind: 'mark-items', size: 2, count: 7 }, { kind: 'mark-format', format: 'xxxw' }];
  for (const mark of marks) {
    await session.editInstruction('0x101a', mark);
    await session.startAnalysisJob({ passes: ['aar'] });
    expect(await jumps(), mark.kind).toEqual([0x100e, 0x1015]);
    await session.editInstruction('0x101a', { kind: 'clear-data', bytes: 14 });
  }
  await session.startAnalysisJob({ passes: ['aar'] });
  expect(await jumps()).toEqual([0x100e, 0x1015, 0x101e]);
});

withEngine('a prototype does not take the name whose signature another function shows', async () => {
  const { session } = await recorded({ name: 'debug-pie', data: fixture('debug-pie') });
  await session.startAnalysisJob({ depth: 2 });
  const { items } = session.listFunctions({ query: 'dbg.' });
  const [main, sum] = ['dbg.main', 'dbg.sum'].map(name => items.find(fn => fn.name === name)!.addr);
  const prototype = { kind: 'prototype' as const, returns: 'char *', parameters: [{ name: 'x', type: 'char *' }] };
  const before = await session.describeFunction(sum);
  await expect(session.editFunction(main, { ...prototype, name: 'sum' })).rejects.toThrow('dbg.sum shows the signature named sum. Choose another name.');
  expect(await session.describeFunction(sum)).toEqual(before);
  expect((await session.editFunction(main, { ...prototype, name: 'start' })).function!.record.name).toBe('start');
});

parity('a function can end between two blocks', async () => {
  const { session } = await recorded({ name: 'libexample.so', data: fixture('libexample.so') }, { analysisDepth: 1 });
  await session.startAnalysisJob();
  const [name, end] = ['sym.register_tm_clones', '0x10a8'];
  const blocks = 'afbj @ ' + name;
  const [native] = reference(resolve(fixtures!, 'libexample.so'), ['aa;afu ' + end + ' @ ' + name + ';' + blocks]);
  const cut = await session.editFunction((await startOf(session, name))!, { kind: 'resize', end });
  expect(cut).toMatchObject({ changed: true, delta: { beforeBlocks: 4, afterBlocks: 3, beforeBytes: 57, afterBytes: 50 } });
  expect(parseNativeJson(await session.executeCommand(blocks))).toEqual(parseNativeJson(native));
});

withEngine('arguments that the code never reads stay when the variables are found again', async () => {
  for (const [name, fn, place] of [['mac.o', 'main', { type: 'reg', reg: 'x1' }], ['i386.o', 'sym.main', { type: 'stack', stack: 8 }]] as const) {
    const { session } = await recorded({ name, data: fixture(name) }, { analysisDepth: 1 });
    await session.startAnalysisJob();
    const at = (await startOf(session, fn))!;
    const parameters = [{ name: 'a', type: 'int' }, { name: 'names', type: 'char *[4]' }];
    const typed = await session.editFunction(at, { kind: 'prototype', returns: 'int', parameters });
    const found = await session.editFunction(at, { kind: 'recover-variables' });
    expect(found.function!.variables).toEqual(typed.function!.variables);
    expect(found.function!.variables).toContainEqual({ name: 'names', type: expect.stringMatching(/^char \*/), arg: true, storage: place });
    session.close();
  }
});

withEngine('variables that changed names with each other keep them when they are found again', async () => {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'stripped', data: fixture('stripped') }, { deferAnalysis: true, analysisDepth: 2 });
  await session.startAnalysisJob();
  const named = () => session.describeFunction('0x1139')!.variables.map(({ name, storage }) => [name, storage.reg ?? storage.stack]);
  expect(named()).toEqual([['arg1', 'rdi'], ['var_ch', -12]]);
  for (const [name, next] of [['arg1', 'kept'], ['var_ch', 'arg1'], ['kept', 'var_ch']])
    await session.editFunction('0x1139', { kind: 'rename-variable', name, next });
  await session.editFunction('0x1139', { kind: 'recover-variables' });
  expect(named()).toEqual([['var_ch', 'rdi'], ['arg1', -12]]);
});

withEngine('an end that cannot be the end of a function says what to do', async () => {
  // xor eax, eax; ret at 0x1000. test edi, edi; je 0x1000; mov eax, 1; ret at 0x1010.
  const { file } = sample('31c0c3'.padEnd(32, 'c') + '85ff74ecb801000000c3');
  const { session } = await recorded(file);
  await session.editFunction('0x1010', { kind: 'create', name: 'later' });
  const cut = (end: string) => session.editFunction('0x1010', { kind: 'resize', end });
  await expect(cut('0x1014')).rejects.toThrow('This function also has the block at 0x1000 before its start, which no end can cut off. ' +
    'Remove it first. If it is a function of its own, create that afterwards.');
  await session.editFunction('0x1010', { kind: 'remove-block', address: '0x1000' });
  await session.editFunction('0x1000', { kind: 'create', name: 'earlier' });
  await expect(cut('0x1016')).rejects.toThrow('The instruction at 0x1014 goes on to 0x1019. Take the start or the end of it.');
  expect((await cut('0x1019')).function!.blocks.map(({ address, size }) => [address, size])).toEqual([['0x1010', 4], ['0x1014', 5]]);
});
