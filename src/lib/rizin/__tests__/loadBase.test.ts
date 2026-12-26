import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect } from 'vitest';
import { createContext, forkContext, getContext, getRevision, listRevisionMeta } from '../contextStore';
import { parseNativeJson } from '../nativeJson';
import { readProject } from '../projectBundle';
import type { RizinSession } from '../rizinSession';
import { fixture, fixtures, native, parity, reference, startSession, withEngine } from './engine';

const base = '0x500000';
const reports = ['iej', 'omlj', 'aflj', 'axlj', 'pdj 4'];
// the release leaves debug names, and what it learns from them, at the file's own base.
const fromDebug = ['signature', 'nlocals', 'nargs', 'regvars', 'stackvars'];
const settled = (report: string) => JSON.stringify(parseNativeJson(report),
  (key, value) => fromDebug.includes(key) ? undefined : key === 'name' && typeof value === 'string' ? value.replace(/^(?:dbg|sym)\./, '') : value);
let live: RizinSession | null = null;
afterEach(() => live?.close());

async function open(contextId: string, name: string, restore?: Uint8Array) {
  const session = live = await startSession();
  await session.open({ name, data: fixture(name) }, { contextId, enableCache: false, deferAnalysis: true }, restore);
  const engine = (command: string) => session.executeCommand(command);
  const read = async () => {
    const seek = await engine('s');
    await engine('s entry0');
    const rows = [];
    for (const report of reports) rows.push(await engine(report));
    await engine('s ' + seek);
    return rows;
  };
  return { session, engine, read, close: () => session.close() };
}

for (const name of ['debug-pie', 'pe64.exe', 'optimized']) {
  parity('opens ' + name + ' at a chosen base and keeps it', async () => {
    const path = resolve(fixtures!, name);
    const native = reference(path, ['aaa', 's entry0', ...reports], ['-B', base]).slice(2);
    const context = await createContext({ name, data: fixture(name), loadBase: base });
    const first = await open(context.id, name);
    await first.session.startAnalysisJob();
    const shown = await first.read();
    expect(shown.map(settled)).toEqual(native.map(settled));
    await first.engine('CCu moved @ entry0');
    await first.session.flush();
    const exported = await readProject(await first.session.exportProject());
    await first.close();

    const again = await open(context.id, name);
    expect(again.session.isAnalysisComplete).toBe(true);
    expect(await again.engine('CC. @ entry0')).toContain('moved');
    expect((await again.read()).slice(0, 4)).toEqual(shown.slice(0, 4));
    await again.close();

    const copy = await createContext({ name, data: fixture(name) });
    const imported = await open(copy.id, name, exported!.rzdb);
    expect((await imported.read()).slice(0, 4)).toEqual(shown.slice(0, 4));
    await imported.close();
  });
}

parity('has the source lines, names and arguments of the debug information at a chosen base', async () => {
  const [lines, , signature, listing] = reference(resolve(fixtures!, 'debug-pie'), ['ixj', 'aaa', 'afs @ dbg.sum', 'pdf @ main']);
  const { id } = await createContext({ name: 'debug-pie', data: fixture('debug-pie'), loadBase: base });
  const { session, engine, close } = await open(id, 'debug-pie');
  const moved = (parseNativeJson(lines) as { addr: number }[]).map(row => ({ ...row, addr: row.addr + Number(base) }));
  expect(parseNativeJson(await engine('ixj'))).toEqual(moved);
  await session.startAnalysisJob();
  expect((await engine('afs @ dbg.sum')).trim()).toBe(signature);
  expect(signature).toContain('int n');
  const comments = (text: string, by = 0) => [...text.matchAll(/0x([0-9a-f]+)\b.*sample\.c:(\d+)/g)].map(([, at, line]) => [parseInt(at, 16) + by, Number(line)]);
  const printed = comments(listing, Number(base));
  expect(printed).toHaveLength(6);
  expect(comments(await engine('pdf @ main'))).toEqual(printed);
  await close();
});

withEngine('follows a file that was moved in the terminal', async () => {
  const context = await createContext({ name: 'debug-pie', data: fixture('debug-pie') });
  const first = await open(context.id, 'debug-pie');
  const before = JSON.parse(await first.engine('iej'))[0].vaddr;
  await first.engine('oob ' + base);
  await first.session.startAnalysisJob();
  const functions = await first.engine('aflj');
  await first.session.flush();
  expect((await getContext(context.id))?.loadBase).toBe(base);
  await expect(first.session.exportProject('legacy')).rejects.toThrow('address mapping');
  const [natural] = (await listRevisionMeta(context.id)).filter(revision => revision.reason === 'open');
  await first.close();

  const older = await forkContext(context.id, 'before', natural.id);
  const copy = await open(older!.id, 'debug-pie');
  expect(JSON.parse(await copy.engine('iej'))[0].vaddr).toBe(before);
  expect(copy.session.snapshot().loadBase).toBeNull();
  await copy.close();
  expect((await getContext(older!.id))?.loadBase).toBeUndefined();

  const moved = await open(context.id, 'debug-pie');
  expect(JSON.parse(await moved.engine('iej'))[0].vaddr).toBe(before + Number(base));
  expect(await moved.engine('aflj')).toBe(functions);
  await moved.session.importProject((await getRevision(natural.id))!.rzdb, natural.id);
  expect(JSON.parse(await moved.engine('iej'))[0].vaddr).toBe(before);
  expect((await getContext(context.id))?.loadBase).toBeUndefined();
  await moved.close();
});

withEngine('knows the base of the program when another file is selected or closed', async () => {
  const context = await createContext({ name: 'debug-pie', data: fixture('debug-pie'), loadBase: base });
  const { session, engine, close } = await open(context.id, 'debug-pie');
  await session.projectFiles({ add: [{ path: 'four.bin', data: new Uint8Array(4) }] });
  await engine('o+ four.bin 0xa00000');
  expect(session.snapshot().loadBase).toBe(base);
  const closed = await session.executeCommandDetailed('o- 7');
  expect(closed.error).toBeUndefined();
  expect(session.snapshot().loadBase).toBe(base);
  expect((await session.executeCommandDetailed('iI')).advice).toContain('ou <number>');
  await engine('ou 3');
  expect(JSON.parse(await engine('iIj')).baddr).toBe(Number(base));
  await close();
});

withEngine('keeps the base of the open file when only the setting was changed', async () => {
  const context = await createContext({ name: 'debug-pie', data: fixture('debug-pie') });
  const first = await open(context.id, 'debug-pie');
  await first.session.startAnalysisJob();
  const functions = await first.engine('aflj');
  await first.engine('e bin.baddr=' + base);
  await first.engine('CCu kept @ entry0');
  await first.session.flush();
  expect(Number(await first.engine('e bin.baddr'))).toBe(Number(base));
  await first.close();

  const again = await open(context.id, 'debug-pie');
  expect(await again.engine('aflj')).toBe(functions);
  expect(await again.engine('CC. @ entry0')).toContain('kept');
  await again.close();
});

withEngine('copies the base with a project that was never opened', async () => {
  const context = await createContext({ name: 'debug-pie', data: fixture('debug-pie'), loadBase: base });
  const copy = await forkContext(context.id);
  expect((await getContext(copy!.id))?.loadBase).toBe(base);
});

withEngine('refuses a base the file does not fit at', async () => {
  const context = await createContext({ name: 'debug-pie', data: fixture('debug-pie'), loadBase: '0xffffffffffffffff' });
  await expect(open(context.id, 'debug-pie')).rejects.toThrow('base');
});

parity('opens a native project at the base it was made at', async ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), 'rzweb-base-'));
  onTestFinished(() => rmSync(dir, { recursive: true }));
  const project = join(dir, 'moved.rzdb');
  const file = resolve(fixtures!, 'debug-pie');
  const run = (...args: string[]) => execFileSync(native!, ['-N', '-qq', '-e', 'scr.color=0', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  run('-B', base, '-c', 'aaa;Ps ' + project, file);
  const context = await createContext({ name: 'debug-pie', data: fixture('debug-pie') });
  const { session, engine, close } = await open(context.id, 'debug-pie');
  await session.importProject(readFileSync(project));
  expect(settled(await engine('aflj'))).toBe(settled(run('-B', base, '-c', 'aaa;aflj', file)));
  expect(JSON.parse(await engine('iIj')).baddr).toBe(Number(base));
  await close();
});
