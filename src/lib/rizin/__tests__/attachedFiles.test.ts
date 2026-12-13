import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { FileBytes } from '../../../../mcp/src/fileBytes';
import { startFrom } from '../../../../mcp/src/ownWork';
import { decodeExtras } from '../../../../mcp/src/projectExtras';
import * as store from '../contextStore';
import { createContext, deleteContext, forkContext, getArtifact, getRevision, listContexts, listRevisionMeta, readLog } from '../contextStore';
import { readProject } from '../projectBundle';
import type { RizinWorkerEvent } from '../rizinProtocol';
import { containers, native, reference, runtime, startSession } from './engine';

const withDebug = it.skipIf(!runtime || !native || !containers);
const sample = (name: string) => Uint8Array.from(readFileSync(resolve(containers!, name)));
const reports = ['aflj', 'afvlj @@F', 'ixj', 'tsj'];

function nativeAnswers() {
  const folder = mkdtempSync(join(tmpdir(), 'rzweb-debug-'));
  onTestFinished(() => rmSync(folder, { recursive: true }));
  for (const name of ['shapes-stripped', 'shapes.debug']) copyFileSync(resolve(containers!, name), join(folder, name));
  return reference(join(folder, 'shapes-stripped'), ['aa;aaa', ...reports]).slice(1);
}

async function open(contextId?: string, name = 'shapes-stripped') {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name, data: sample(name) }, { contextId, enableCache: false, deferAnalysis: true });
  const read = async () => {
    const answers = [];
    for (const report of reports) answers.push((await session.executeCommand(report)).trim());
    return answers;
  };
  return { session, read, lines: async () => (await read())[2] };
}
afterEach(async () => {
  for (const { id } of await listContexts()) await deleteContext(id);
});
const project = async () => (await createContext({ name: 'shapes', data: sample('shapes-stripped') })).id;

withDebug('analyzes with an attached debug file like native, and keeps it through reopening, a copy and going back', async () => {
  const expected = nativeAnswers();
  const id = await project();
  let { session, read, lines } = await open(id);
  expect(await lines()).toMatch(/^No source info/);
  session.seek('0x401060');
  const [file] = await session.projectFiles({ add: [{ path: 'build/shapes.debug', data: sample('shapes.debug') }] });
  expect(file).toMatchObject({ path: 'build/shapes.debug', role: 'debug', size: sample('shapes.debug').length, stored: true });
  expect([file.late, (await session.executeCommand('s')).trim()]).toEqual([undefined, '0x401060']);
  expect(await lines()).toBe(expected[2]);
  await session.close();

  ({ session, read, lines } = await open(id));
  await session.startAnalysisJob();
  expect(await read()).toEqual(expected);
  await session.close();
  const copy = await forkContext(id);
  ({ session, read, lines } = await open(copy!.id));
  expect([(await read())[0], await lines()]).toEqual([expected[0], expected[2]]);
  expect(await session.projectFiles({ remove: 'build/shapes.debug' })).toEqual([]);
  expect(await lines()).toMatch(/^No source info/);
  const attached = (await listRevisionMeta(copy!.id)).at(-1)!;
  await session.importProject((await getRevision(attached.id))!.rzdb, attached.id);
  expect(await lines()).toBe(expected[2]);
  expect((await readLog(copy!.id))!.map(({ text }) => text).slice(-2)).toEqual(['Debug file build/shapes.debug removed from the project',
    expect.stringContaining('Restored: ')]);
});

withDebug('shows the lines of a debug file in an analyzed project and refuses the file of another build', async () => {
  const { session, read, lines } = await open(await project());
  await session.startAnalysisJob();
  const [functions] = await read();
  await expect(session.projectFiles({ add: [{ path: 'x', role: 'debug', data: sample('other.debug') }] })).rejects.toThrow('build ID differs');
  expect(await session.projectFiles()).toEqual([]);
  const [other] = await session.projectFiles({ add: [{ path: 'a/other.debug', data: sample('other.debug') }] });
  expect(other).toMatchObject({ role: 'other', note: 'other.debug is not used as a debug file. The GNU build ID differs from the original binary.' });
  expect((await session.projectFiles())[0].note).toBeUndefined();
  await session.projectFiles({ remove: 'a/other.debug' });
  const [cut] = await session.projectFiles({ add: [{ path: 'cut.debug', data: sample('shapes.debug').subarray(0, 5000) }] });
  expect(cut).toMatchObject({ role: 'other', note: expect.stringMatching(/^cut\.debug is not used as a debug file\. .* exceeds file length\.$/) });
  await session.projectFiles({ remove: 'cut.debug' });
  expect(await lines()).toMatch(/^No source info/);
  expect((await session.projectFiles({ add: [{ path: 'shapes.debug', data: sample('shapes.debug') }] }))[0].late).toBe(true);
  expect(JSON.parse(await lines()).length).toBeGreaterThan(3);
  expect((await read())[0]).toBe(functions);
});

withDebug('says that a debug file came after other work, and a new project takes its names like native', async () => {
  const expected = nativeAnswers();
  const { session } = await open(await project());
  const at = session.getCurrentAddress();
  await session.editAnnotation({ kind: 'comment', address: at, value: 'first' });
  expect((await session.projectFiles({ add: [{ path: 'shapes.debug', data: sample('shapes.debug') }] }))[0].late).toBe(true);
  const { files, work } = session.ownWork([]);
  const start = startFrom(files, work, { base: session.snapshot().ownBase });
  await session.close();
  const again = await open((await createContext({ name: 'shapes', data: sample('shapes-stripped'), ...start })).id);
  await again.session.startAnalysisJob();
  expect(await again.read()).toEqual(expected);
  expect((await again.session.executeCommand('CC. @ ' + at)).trim()).toBe('first');
  expect((await again.session.projectFiles())[0].late).toBeUndefined();
});

withDebug('takes back a file that could not be saved', async () => {
  const id = await project();
  const { session, lines } = await open(id);
  const commit = vi.spyOn(store, 'commitRevision').mockRejectedValue(new DOMException('full', 'QuotaExceededError'));
  onTestFinished(() => commit.mockRestore());
  await expect(session.projectFiles({ add: [{ path: 'shapes.debug', data: sample('shapes.debug') }] })).rejects.toThrow('full');
  commit.mockRestore();
  expect(await session.projectFiles()).toEqual([]);
  expect(await lines()).toMatch(/^No source info/);
});

withDebug('exports the bytes of attached files on request and finds a missing one again by its content', async () => {
  const id = await project();
  const { session } = await open(id);
  const notes = new TextEncoder().encode('about');
  await session.projectFiles({ add: [{ path: 'shapes.debug', data: sample('shapes.debug') }, { path: 'a/notes.txt', data: notes }, { path: 'b/notes.txt', data: notes }] });
  const extras = async (attached: boolean) => {
    const bundle = (await readProject(await session.exportProject('bundle', attached)))!;
    return decodeExtras(bundle, FileBytes.of(bundle.binary!));
  };
  expect((await extras(false)).attached).toBeUndefined();
  expect((await extras(true)).attached!.map(({ data }) => data)).toEqual([sample('shapes.debug'), notes]);
  const [file] = await session.projectFiles();
  expect(await session.projectFile(file.sha256)).toEqual(sample('shapes.debug'));

  const rzdb = await session.exportProject('raw');
  await session.close();
  await deleteContext(id);
  const again = await open((await createContext({ name: 'shapes', data: sample('shapes-stripped'), rzdb })).id);
  expect((await again.session.projectFiles()).map(({ stored }) => stored)).toEqual([false, false, false]);
  expect(await again.lines()).toMatch(/^No source info/);
  await expect(again.session.projectFiles({ found: sample('other.debug') })).rejects.toThrow('None of the missing files has its SHA-256');
  const events: string[] = [];
  (again.session as unknown as { emit: (event: RizinWorkerEvent) => void }).emit = ({ event }) => events.push(event);
  expect((await again.session.projectFiles({ found: notes })).map(({ stored }) => stored)).toEqual([false, true, true]);
  expect(events).toContain('analysisChanged');
  await again.session.projectFiles({ found: sample('shapes.debug') });
  expect(JSON.parse(await again.lines()).length).toBeGreaterThan(3);
  expect((await getArtifact(file.sha256))?.fileName).toBe('shapes.debug');
});

withDebug('keeps attached files of a private tab in memory only', async () => {
  const { session, lines } = await open();
  await session.projectFiles({ add: [{ path: 'shapes.debug', data: sample('shapes.debug') }] });
  const [file] = await session.projectFiles();
  expect(file.stored).toBe(true);
  expect(JSON.parse(await lines()).length).toBeGreaterThan(3);
  expect(await store.hasArtifact(file.sha256)).toBe(false);
});

withDebug('takes files into a raw project, where rizin names none', async () => {
  const session = await startSession();
  onTestFinished(() => session.close());
  const target = { arch: 'x86', bits: 64, bigEndian: false, base: 0 };
  await session.open({ name: 'shapes', data: sample('shapes-stripped'), target }, { enableCache: false, deferAnalysis: true });
  const add = ['shapes.debug', 'libc.so.6'].map(path => ({ path, data: sample('shapes.debug') }));
  const files = await session.projectFiles({ add: [...add, { path: 'empty.h', data: new Uint8Array() }] });
  expect(files.map(({ path, role, size }) => [path, role, size > 0])).toEqual([['shapes.debug', 'other', true], ['libc.so.6', 'other', true], ['empty.h', 'other', false]]);
});

withDebug('a program is not its own library, but two can need each other', async () => {
  const create = async (name: string) => {
    const { id, artifactHash, fileSize } = await createContext({ name, data: sample(name) });
    return { id, link: (path: string) => ({ link: { path, role: 'library' as const, sha256: artifactHash, size: fileSize, addedAt: 1, projectId: id } }) };
  };
  const [program, again, other] = [await create('shapes-stripped'), await create('shapes-stripped'), await create('greeter')];
  const { session: second } = await open(other.id, 'greeter');
  await second.projectFiles(program.link('libgreet.so'));
  await second.close();
  const { session } = await open(program.id);
  for (const same of [program, again]) await expect(session.projectFiles(same.link('libc.so.6'))).rejects.toThrow('This is the program itself');
  await expect(session.projectFiles({ add: [{ path: 'libc.so.6', role: 'library', data: sample('shapes-stripped') }] })).rejects.toThrow('This is the program itself');
  expect(await session.projectFiles()).toEqual([]);
  expect(await session.projectFiles(other.link('libc.so.6'))).toMatchObject([{ path: 'libc.so.6', role: 'library', projectId: other.id }]);
});
