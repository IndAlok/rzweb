import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, expect, onTestFinished } from 'vitest';
import { fileLinks } from '../../../../mcp/src/fileLinks';
import type { FormatQuery } from '../../../../mcp/src/formatDescriptions';
import { readLine } from '../calculation';
import { createContext, deleteContext, getRevision, listContexts, listRevisionMeta } from '../contextStore';
import { address64 } from '../mappedPage';
import { parseNativeJson } from '../nativeJson';
import { locate } from '../navigation';
import { fixture, fixtures, native, parity, reference, startSession, withEngine } from './engine';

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
  expect([file.role, file.signatures]).toEqual(['data', 1]);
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

parity('one hash at a time gives what iT shows', async () => {
  const small = await opened('tiny');
  const { names } = small.hashFile();
  const [known] = reference(sample('tiny'), ['iTj']);
  expect(Object.fromEntries(names!.map(name => [name, small.hashFile(name).hash!.value]))).toEqual(JSON.parse(known));
});

withEngine('a file that is too large for iT gets its hashes, and the refusal of iT leads to them', async () => {
  const data = new Uint8Array(11 * 2 ** 20);
  data.set(fixture('tiny'));
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'large', data }, { enableCache: false, deferAnalysis: true });
  const sha256 = async () => ((await session.readRecords('iTj')).items as { name: string; value: string }[]).find(({ name }) => name === 'sha256')!.value;
  expect(await sha256()).toBe(createHash('sha256').update(data).digest('hex'));
  session.setWriteMode(true);
  await session.executeCommand('wx 41 @ 0x400000');
  data[0] = 0x41;
  const edited = createHash('sha256').update(data).digest('hex');
  expect(await sha256()).toBe(edited);

  const { error, advice } = await session.executeCommandDetailed('iT', undefined, true);
  expect(error).toMatch('Computing file hashes failed');
  const [, command] = /says\. (.*) calculates one of them/.exec(advice!)!;
  expect((await session.executeCommand(command)).trim()).toBe(edited);
});

parity('a line is a number, an instruction or bytes, and equals what native says', async () => {
  const session = await opened('tiny');
  const found = async (text: string) => {
    const { readings, problem } = await readLine(session as never, text, 0x401100, name => locate(session as never, name, [], fileLinks([], [], 0), 0));
    return problem || Object.fromEntries(readings.flatMap(({ rows }) => rows.map(({ name, text }) => [name, text])));
  };
  const answers = (...commands: string[]) => reference(sample('tiny'), commands).map(text => text.trim());
  for (const sum of ['0x10+4*2', '(1+2)*3', '2*-3', '1<<4', '6^3', '7%4', '0xffffffffffffffff', '~1', '0x7fffffff+1']) {
    const { hex, octal } = parseNativeJson(answers(`%j "${sum}"`)[0]) as { hex: string; octal: string };
    expect(await found(sum), sum).toMatchObject({ hex: address64(hex), octal: '0' + octal.replace(/^0+/, '') });
  }
  expect(await found('0-1')).toMatchObject({ decimal: '18446744073709551615', 'signed, 64 bits': '-1' });
  expect(await found('main+0x10')).toMatchObject({ hex: address64((parseNativeJson(answers('%j main+0x10')[0]) as { hex: string }).hex) });
  const [jump, call, back] = answers('pa "jmp 0x401200" @ 0x401100', 'pa "call main" @ 0x401100', 'pad e9fb000000 @ 0x401100');
  expect(await found('jmp 0x401200')).toEqual({ '5 bytes': jump });
  expect(await found('call main')).toEqual({ '5 bytes': call });
  expect(await found('e9 fb 00 00 00')).toEqual({ '': back });
  expect(await found('nop; ret')).toEqual({ '2 bytes': '90c3' });
  expect(await found('1/0')).toBe('Rizin says: Division by Zero');
  expect(await found('nothing+1')).toMatch('no single place with the name nothing');
  for (const wrong of ['1+', '3 4', '(1+2', 'mov "eax', '`s 0`', '1;s 0', '$(s 0)']) expect(await found(wrong), wrong).toMatch('Rizin reads no number');
  expect(await found('0x10000000000000000')).toBe('A number has up to 64 bits.');
});
