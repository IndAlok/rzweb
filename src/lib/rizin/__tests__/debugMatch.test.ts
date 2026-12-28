import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, expect, it, onTestFinished } from 'vitest';
import { debugNote, matchDebugFile, wantedDebug } from '../../../../mcp/src/debugMatch';
import { FileBytes } from '../../../../mcp/src/fileBytes';
import { checkWorkspace } from '../../../../mcp/src/projectExtras';
import { createContext, deleteContext, listContexts } from '../contextStore';
import { containers, fixture, fixtures, native, reference, runtime, startSession, unless } from './engine';

const without = Boolean(containers) && !existsSync(resolve(containers!, 'point.pdb')) && 'the containers have no point.pdb';
const sample = (name: string) => Uint8Array.from(readFileSync(resolve(containers!, name)));
const wanted = (program: Uint8Array) => wantedDebug(FileBytes.of(program));
const note = (program: Uint8Array) => debugNote(FileBytes.of(program));
const match = (program: Uint8Array, data: Uint8Array) => matchDebugFile(FileBytes.of(program), data);

afterEach(async () => {
  for (const { id } of await listContexts()) await deleteContext(id);
});

unless(without, it.skipIf(!containers))('takes a pdb and a dsym of the same build only', () => {
  const [program, pdb, apple, dsym] = ['point.exe', 'point.pdb', 'point.macho', 'point.dsym'].map(sample);
  const { id, name } = wanted(program);
  expect(name).toBe('point.pdb');
  expect(note(program)).toBe(`This program asks for its debug file point.pdb (GUID and age ${id}).`);
  expect(note(sample('shapes-stripped'))).toMatch(/^This program asks for its debug file shapes\.debug \(build ID [0-9a-f]{40}\)\.$/);
  expect(note(apple)).toBeNull();
  expect(match(program, pdb)).toEqual({ identity: { source: 'PDB GUID and age', expectedName: name, buildId: id }, data: pdb });
  const change = (data: Uint8Array, at: number) => data.map((byte, i) => i === at ? byte ^ 1 : byte);
  const later = change(program, Buffer.from(program).indexOf('RSDS') + 20);
  expect(() => match(later, pdb)).toThrow(`belongs to another build. The program needs point.pdb with the GUID and age ${id!.slice(0, -1)}0, this one has ${id}.`);
  expect(() => match(program, pdb.subarray(0, 700))).toThrow('This PDB file is damaged or cut off.');
  expect(() => match(program, dsym)).toThrow('not a PDB file');
  expect(() => match(program.subarray(0, 200), pdb)).toThrow('This program is damaged or cut off.');

  const uuid = wanted(apple).id!;
  expect(uuid).toMatch(/^[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}$/);
  expect(match(apple, dsym)).toEqual({ identity: { source: 'Mach-O UUID', expectedName: null, buildId: uuid }, data: dsym });
  const at = Buffer.from(dsym).indexOf(Buffer.from(uuid.replace(/-/g, ''), 'hex'));
  expect(() => match(apple, change(dsym, at))).toThrow('belongs to another build. The program needs the one with the UUID ' + uuid);
  expect(() => match(apple, apple)).toThrow('no DWARF debug information');
  expect(() => match(apple, pdb)).toThrow('Contents/Resources/DWARF of the .dSYM folder');
  const universal = Buffer.concat([Buffer.alloc(64), change(dsym, at), dsym]);
  universal.writeUInt32BE(0xcafebabe);
  universal.writeUInt32BE(2, 4);
  for (const i of [0, 1]) universal.set([64 + i * dsym.length, dsym.length].flatMap(value => [value >>> 24, value >> 16 & 255, value >> 8 & 255, value & 255]), 16 + 20 * i);
  expect(match(apple, Uint8Array.from(universal)).data).toEqual(dsym);
});

it.skipIf(!containers)('reads only the headers of a large program', () => {
  const data = sample('shapes-stripped');
  let bytes = 0;
  const program = new FileBytes({
    size: 5 * 2 ** 30,
    read(at, target) {
      bytes += target.length;
      target.set(data.subarray(at, at + target.length));
    },
  });
  expect(matchDebugFile(program, sample('shapes.debug')).identity).toEqual(match(data, sample('shapes.debug')).identity);
  expect(debugNote(program)).toBe(note(data));
  expect(bytes).toBeLessThan(2 ** 20);
});

it.skipIf(!containers)('opens records of its own debug file, with and without the description of the file', () => {
  const program = FileBytes.of(sample('shapes-stripped'));
  const { id, name } = wantedDebug(program);
  const reports = { ixfj: [], ixj: [], isj: [] };
  const old = { fileName: 'x.debug', reports, identity: { source: 'GNU debug link', expectedName: name, buildId: id } };
  const described = { ...old, schema: 2, role: 'debug', sha256: 'a'.repeat(64), size: 5, addedAt: 7 };
  for (const debug of [old, described]) expect(checkWorkspace({ debug }, program).debug).toEqual(debug);
  for (const change of [{ sha256: 'a' }, { size: -1 }, { addedAt: 'x' }, { role: 'source' }, { schema: 1 }, { identity: { source: 'GNU build ID', buildId: 'ab' } }]) {
    expect(() => checkWorkspace({ debug: { ...described, ...change } }, program)).toThrow('invalid workspace');
  }
  expect(() => checkWorkspace({ debug: { ...described, schema: 3 } }, program)).toThrow('newer version');
  const filled = { ixfj: [{ name: 'a.c' }], ixj: [{ file: 'a.c', line: 1, addr: 16 }], isj: [{ name: 'main', vaddr: '18446744073709551615', is_imported: false }] };
  expect(checkWorkspace({ debug: { ...described, reports: filled } }, program).debug!.reports).toEqual(filled);
  for (const row of [null, 'x', { addr: 'x' }, { vaddr: 1.5 }, { addr: {} }, { name: {} }, { file: 5 }, { size: [1] }])
    expect(() => checkWorkspace({ debug: { ...described, reports: { ...filled, isj: [row] } } }, program), JSON.stringify(row)).toThrow('invalid workspace');
});

it.skipIf(!fixtures)('says when a program cannot have a debug file', () => {
  expect(() => match(fixture('pe64.exe'), new Uint8Array(64))).toThrow('This program has no PDB GUID');
  expect(() => match(fixture('mac.o'), new Uint8Array(64))).toThrow('This program has no UUID');
  expect(() => match(fixture('constant.wasm'), new Uint8Array(64))).toThrow('Debug files belong to ELF, PE and Mach-O programs.');
});

const reports = ['aflj', 'afvlj @@F', 'avglj', 'ixj', 'tsj', 'flj'];
// a loaded project lists some rows in another order.
const sorted = (answers: string[]) => answers.map(answer => answer.split('\n').flatMap(line => line.startsWith('[') ? JSON.parse(line) : line)
  .map(row => JSON.stringify(row)).sort());

for (const [name, debug] of [['point.exe', 'point.pdb'], ['point.macho', 'point.dsym']]) {
  unless(without, it.skipIf(!runtime || !native || !containers))(`analyzes ${name} with ${debug} like native`, async () => {
    const pdb = debug.endsWith('.pdb');
    const folder = mkdtempSync(join(tmpdir(), 'rzweb-debug-'));
    onTestFinished(() => rmSync(folder, { recursive: true }));
    const program = join(folder, name);
    copyFileSync(resolve(containers!, name), program);
    const file = pdb ? join(folder, debug) : join(program + '.dSYM/Contents/Resources/DWARF', name);
    mkdirSync(dirname(file), { recursive: true });
    copyFileSync(resolve(containers!, debug), file);
    const [info, , , ...expected] = reference(program, ['iIj', pdb ? 'idp ' + file : 's', 'aa;aaa', ...reports]);

    const { id } = await createContext({ name, data: sample(name) });
    const open = async () => {
      const session = await startSession();
      onTestFinished(() => session.close());
      await session.open({ name, data: sample(name) }, { contextId: id, enableCache: false, deferAnalysis: true });
      const read = async () => {
        const answers = [];
        for (const report of reports) answers.push((await session.executeCommand(report)).trim());
        return answers;
      };
      return { session, read };
    };
    let { session, read } = await open();
    if (pdb) expect(JSON.parse(info).guid).toBe(wanted(sample(name)).id);
    const [listed] = await session.projectFiles({ add: [{ path: 'build/' + debug, data: sample(debug) }] });
    expect(listed).toMatchObject({ role: 'debug', stored: true });
    await session.startAnalysisJob();
    expect(session.snapshot().job?.status).toBe('idle');
    expect(await read()).toEqual(expected);
    expect(expected.join()).toContain('area');
    expect(expected[2]).toContain('origin');
    await session.close();
    const probe = await startSession();
    onTestFinished(() => probe.close());
    const beside = { files: [listed], attached: [{ hash: listed.sha256, data: sample(debug), fileName: debug, fileSize: listed.size }] };
    await probe.open(pdb ? { name, data: sample(name), start: beside } : { name: debug, data: sample(debug) }, { noAnalysis: true, enableCache: false });
    const tables = pdb ? ['idpij /usr/lib/debug/' + debug] : ['ixfj', 'ixj', 'isj'];
    const answers = pdb ? reference(program, ['idpij ' + file]) : reference(file, tables);
    for (const [i, table] of tables.entries()) expect((await probe.executeCommand(table)).trim()).toBe(answers[i]);
    await probe.close();
    ({ session, read } = await open());
    expect(sorted(await read())).toEqual(sorted(expected));
    expect(session.snapshot().analyzed.depth).toBe(2);
  });
}
