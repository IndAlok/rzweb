import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, expect, onTestFinished } from 'vitest';
import type { FormatQuery } from '../../../../mcp/src/formatDescriptions';
import { createContext, deleteContext, getRevision, listContexts, listRevisionMeta } from '../contextStore';
import { parseNativeJson } from '../nativeJson';
import { fixture, fixtures, native, parity, reference, startSession } from './engine';

afterEach(async () => {
  for (const { id } of await listContexts()) await deleteContext(id);
});

const sample = (name: string) => resolve(fixtures!, name);
const names = (text: string) => (parseNativeJson(text) as { name: string; size: unknown }[]).map(({ name, size }) => [name, size]);
const opened = async (name: string, contextId?: string) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name, data: fixture(name) }, { contextId, enableCache: false, deferAnalysis: true });
  return session;
};

// signatures of a program that has its symbols, for one that lost them.
function signatures() {
  const folder = mkdtempSync(join(tmpdir(), 'rzweb-data-'));
  onTestFinished(() => rmSync(folder, { recursive: true }));
  const path = join(folder, 'own.sig');
  reference(sample('optimized'), ['aa', 'Fc ' + path]);
  return { path, data: Uint8Array.from(readFileSync(path)) };
}

parity('an attached signature file names functions like native, and going back takes the names away', async () => {
  const { path, data } = signatures();
  const { id } = await createContext({ name: 'stripped', data: fixture('stripped') });
  const session = await opened('stripped', id);
  const [file] = await session.projectFiles({ add: [{ path: 'own.sig', data }] });
  expect(file.role).toBe('data');
  await expect(session.applySignatures('own.sig')).rejects.toThrow('Analyze the file first');
  await session.executeCommand('aa');
  await session.checkpoint();
  const before = names(await session.executeCommand('aflj'));
  const revision = (await listRevisionMeta(id))[0];

  const receipt = await session.applySignatures('own.sig');
  expect(receipt.matches).toHaveLength(4);
  expect(names(await session.executeCommand('aflj'))).toEqual(names(reference(sample('stripped'), ['aa', 'Fs ' + path, 'aflj'])[2]));
  expect((await session.projectFiles())[0].matched).toBe(4);
  expect((await session.applySignatures('own.sig')).changed).toBe(false);
  await expect(session.applySignatures('other.sig')).rejects.toThrow('no reference data other.sig');

  await session.importProject((await getRevision(revision.id))!.rzdb, revision.id);
  expect(names(await session.executeCommand('aflj'))).toEqual(before);
  expect((await session.projectFiles())[0].matched).toBeUndefined();
});

parity('a damaged signature file is refused and changes nothing', async () => {
  const session = await opened('stripped');
  await session.executeCommand('aa');
  await session.projectFiles({ add: [{ path: 'bad.sig', data: new TextEncoder().encode('garbage') }] });
  const before = await session.executeCommand('aflj');
  await expect(session.applySignatures('bad.sig')).rejects.toThrow('invalid sig magic');
  expect(await session.executeCommand('aflj')).toBe(before);
});

parity('a second engine reads formats of rizin and of the project, with the maps of the project', async () => {
  const session = await opened('tiny');
  await session.projectFiles({ add: [{ path: 'my formats', data: new TextEncoder().encode('pfn start "[4]cx1 magic class"\n') }] });
  await session.fileMaps({ kind: 'add', address: '0x10000', offset: 0, size: 64 });
  const before = await session.executeCommand('tej;pfn');
  const { file, own, maps } = await session.formatSources();
  expect(await session.executeCommand('tej;pfn')).toBe(before);
  // both would be the same module here.
  await session.close();
  const read = async (query: FormatQuery) => {
    const copy = await startSession();
    onTestFinished(() => copy.close());
    await copy.open(file, { enableCache: false, deferAnalysis: true, noAnalysis: true });
    const formats = copy.readFormats(own, query, maps);
    await copy.close();
    return formats;
  };
  const [fields] = reference(sample('tiny'), ['pfo elf64;pf.j elf_header @ 0x400000']);
  const header = { source: 'elf64', name: 'elf_header' };
  expect(await read({ ...header, address: '0x400000' })).toMatchObject({ size: 64, fields: parseNativeJson(fields), text: expect.stringContaining('EM_X86_64') });
  expect(await read({ ...header, address: '0x10000' })).toMatchObject({ size: 64, text: expect.stringContaining('EM_X86_64') });
  expect(await read({ name: 'start', address: '0x400000' })).toMatchObject({ source: 'my formats' });
});

parity('the checksum of a range equals rz-hash', async () => {
  const session = await opened('tiny');
  const { known, found } = session.checksums({ space: 'file', address: '0x0' }, ['sha256', 'crc32']);
  expect(known.map(({ name }) => name)).toContain('entropy');
  const hashed = execFileSync(join(dirname(native!), 'rz-hash'), ['-qq', '-a', 'sha256,crc32', sample('tiny')], { encoding: 'utf8' });
  expect(found!.checksums.map(({ value }) => value)).toEqual(hashed.trim().split(/\s+/));
  expect(() => session.checksums({ space: 'mapped', address: '0xffff0000' }, ['md5'])).toThrow('No mapping contains');
});
