import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { OutputTooLarge } from '../../../../mcp/src/command';
import { bytePattern, PAGE_HITS, textEncodings, type ByteQuery, type TextEncoding } from '../../../../mcp/src/fileSearch';
import { findRecords } from '../../../../mcp/src/instructionSearch';
import type { Address } from '../../../../mcp/src/location';
import { searchMapped, type MappedSearch } from '../../../../mcp/src/mappedSearch';
import { parseNativeJson } from '../../../../mcp/src/nativeJson';
import { automaticScanBytes } from '../../../../mcp/src/stringScan';
import type { RecordSearch, SearchHit } from '../../../../mcp/src/workspaceSearch';
import { ListReceiver, ListSender } from '../longLists';
import { containers, fixture, fixtures, parity, reference, startSession, withEngine } from './engine';

type Session = Awaited<ReturnType<typeof startSession>>;
type Cleanup = (done: () => void | Promise<void>) => void;

const hex = (address: Address) => '0x' + BigInt(address).toString(16);
const places = (rows: { address: Address }[]) => rows.map(({ address }) => hex(address));

function saved(data: Uint8Array, cleanup: Cleanup) {
  const dir = mkdtempSync(join(tmpdir(), 'rzweb-search-'));
  cleanup(() => rmSync(dir, { recursive: true }));
  writeFileSync(join(dir, 'file'), data);
  return join(dir, 'file');
}

async function opened(cleanup: Cleanup, file: Parameters<Session['open']>[0]) {
  const session = await startSession();
  cleanup(() => session.close());
  await session.open(file, { deferAnalysis: true, enableCache: false });
  return session;
}

const found = async (session: Session, pattern: ByteQuery, search: Partial<MappedSearch> = {}) =>
  session.searchMapped({ pattern, ...search });

const rom = { arch: 'x86', bits: 64, bigEndian: false, base: 0x10000 };
const romArgs = ['-n', '-a', 'x86', '-b', '64', '-m', '0x10000'];

parity('finds the same mapped bytes as native', async ({ onTestFinished }) => {
  const regions = { arch: 'arm', bits: 32, bigEndian: false, base: 16384,
    regions: [{ offset: 0, address: 16384, size: 64 }, { offset: 96, address: 32768, size: 128 }] };
  const files = [
    { path: resolve(fixtures!, 'tiny'), patterns: ['00', '4?8b', '7f454c46', 'c3'] },
    { path: resolve(fixtures!, 'a64.o'), patterns: ['00', 'fd??', '1f2003d5'] },
    { path: resolve(containers!, 'high.elf'), patterns: ['00', '7f454c46', 'c3'] },
    { path: resolve(fixtures!, 'raw.bin'), patterns: ['1?', '61', '7f'], target: regions, args: ['-n', '-a', 'arm', '-b', '32',
      '-m', '16384', '-c', 'omr 1 64', '-c', 'om 3 32768 128 96 r-x'] },
  ];
  for (const { path, patterns, target, args } of files) {
    const commands = patterns.map(text => `/xj ${text.replace(/\?/g, '.')} @e:search.in=io.maps,search.overlap=true,search.show_progress=false`);
    const expected = reference(path, commands, args).map(parseNativeJson);
    if (path.endsWith('a64.o')) {
      // native writes a wrong address into these (only a linker builds the table). the file keeps them.
      const [from, to] = [0x178, 0x180], base = 0x8000000;
      const zeros = Array.from(fixture(path).subarray(from, to)).flatMap((byte, i) => byte ? [] : [{ address: base + from + i }]);
      const at = (row: { address: number }) => Number(row.address) - base;
      expected[0] = [...expected[0].filter((row: { address: number }) => at(row) < from || at(row) >= to), ...zeros].sort((a, b) => at(a) - at(b));
    }
    const session = await opened(onTestFinished, { name: 'file', data: fixture(path), target });
    for (const [i, text] of patterns.entries()) {
      const { hits, total, state } = await found(session, { text, kind: 'hex' });
      expect(places(hits as { address: string }[]), path + ' ' + text).toEqual(places(expected[i]));
      expect({ total, state }).toEqual({ total: expected[i].length, state: 'complete' });
      expect((await found(session, { text, kind: 'hex' }, { reverse: true })).hits).toEqual(hits.slice().reverse());
    }
    await session.close();
  }
});

withEngine('gives the file offset of a match in data that the loader changed', async ({ onTestFinished }) => {
  const session = await opened(onTestFinished, { name: 'debug-pie', data: fixture('debug-pie') });
  const maps = parseNativeJson(await session.executeCommand('omlj')) as { name: string; from: number; delta: number }[];
  const { from, delta } = maps.find(({ name, delta }) => name.startsWith('vmap.LOAD') && delta)!;
  const text = Array.from(session.readMemory(hex(String(from)), 8), byte => byte.toString(16).padStart(2, '0')).join('');
  expect((await found(session, { text, kind: 'hex' }, { start: hex(String(from)) })).hits[0]).toMatchObject({ address: hex(String(from)), offset: delta });
});

withEngine('finds bytes across two maps, at the ends of memory and page by page', async ({ onTestFinished }) => {
  const data = fixture('pe64.exe');
  data.set([0xca, 0xfe], 0x7fe);
  const session = await opened(onTestFinished, { name: 'pe64.exe', data });
  const search = async (text: string, options?: Partial<MappedSearch>) => found(session, { text, kind: 'hex' }, options);
  const bytesAt = (address: Address, size: number) =>
    Array.from(session.readMemory(address, size), byte => byte.toString(16).padStart(2, '0')).join('');
  expect((await search('ca fe 00 00')).hits).toMatchObject([{ address: '0x1400011fe', offset: 0x7fe }]);

  const maps = parseNativeJson(await session.executeCommand('omlj')) as { from: Address; to: Address }[];
  const edges = maps.flatMap(({ from, to }) => [BigInt(from), BigInt(to)]).sort((a, b) => (a < b ? -1 : 1));
  const first = edges[0];
  const last = edges[edges.length - 1] - 8n;
  expect((await search(bytesAt(hex(String(first)), 8))).hits[0].address).toBe(hex(String(first)));
  expect((await search(bytesAt(hex(String(last)), 8), { reverse: true })).hits[0].address).toBe(hex(String(last)));

  const { total } = await search('00');
  const zeros: string[] = [];
  for (let page = 0; page * PAGE_HITS < total; page++) zeros.push(...places((await search('00', { page })).hits as { address: string }[]));
  expect(total).toBeGreaterThan(PAGE_HITS);
  expect([zeros.length, new Set(zeros).size]).toEqual([total, total]);
  const together = await search('00', { page: 1, pages: Math.ceil(total / PAGE_HITS) - 1 });
  expect([together.total, places(together.hits as { address: string }[])]).toEqual([total, zeros.slice(PAGE_HITS)]);
  const half = await search('00', { start: '0x140002000', end: '0x140002010', alignment: 4 });
  expect(places(half.hits as { address: string }[]).every(address => BigInt(address) % 4n === 0n)).toBe(true);
  expect(half.total).toBeGreaterThan(0);

  expect(await search('ca fe ba be ca fe')).toMatchObject({ total: 0, hits: [], state: 'complete' });
  await expect(search('00', { start: '0x10', end: '0x20' })).rejects.toThrow('No readable memory is mapped in this range.');
  await expect(search('0')).rejects.toThrow('Enter a pattern');
  await expect(session.searchMapped({ pattern: { text: '00', kind: 'hex' } }, () => true)).rejects.toThrow('Search cancelled');
  expect(await session.executeCommand('%v 1')).toContain('0x1');
});

const encodings = Object.keys(textEncodings) as TextEncoding[];
const encoded = (text: string, encoding: TextEncoding) => bytePattern({ text, kind: 'string', encoding })!.needle;

parity('finds text and expressions like native in every encoding', async ({ onTestFinished }) => {
  const text = "User id=4711, user ID=42 'q' C:\\dir";
  const data = new Uint8Array(0x9000);
  encodings.forEach((encoding, i) => data.set(encoded(text, encoding), 0x1001 * (i + 1)));
  // these cross the end of a window.
  data.set(encoded('id=0815', 'utf8'), 0x3ffd);
  data.set(encoded('id=0816', 'utf16le'), 0x7ffb);
  const expressions = ['id=\\d+', "'\\w'", 'C:\\\\\\w+', 'id=(?:42|0815)', '^User', '(?=.*4711)user'];
  const queries = encodings.flatMap(encoding => [
    { text: 'user id=4', kind: 'string' as const, encoding }, ...expressions.map(text => ({ text, kind: 'regex' as const, encoding })),
  ]);
  const quoted = (text: string) => text.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const expected = reference(saved(data, onTestFinished), queries.map(({ text, kind, encoding }) =>
    `/zj '${quoted(text)}' ${kind === 'regex' ? 'ri' : 'li'} ${encoding} @e:search.in=io.maps,search.show_progress=false`), romArgs).map(parseNativeJson);
  const session = await opened(onTestFinished, { name: 'rom', data, target: rom });
  const marks = async () => [await session.executeCommand('flj'), await session.executeCommand('fslj')];
  const before = await marks();
  for (const [i, query] of queries.entries()) {
    const { hits, state } = await found(session, { ...query, caseInsensitive: true });
    expect({ places: places(hits as { address: string }[]), state }, query.text + ' ' + query.encoding).toEqual({ places: places(expected[i]), state: 'complete' });
  }
  expect(await marks()).toEqual(before);
});

withEngine('shows what an expression matched, and explains one that cannot be used', async ({ onTestFinished }) => {
  const data = new Uint8Array(0x100);
  data.set(encoded("a tab\tand 'quotes' then b", 'utf8'), 0x10);
  const session = await opened(onTestFinished, { name: 'rom', data, target: rom });
  const search = async (text: string, options?: Partial<MappedSearch>) => found(session, { text, kind: 'regex' }, options);
  const labels = async (...query: Parameters<typeof search>) => (await search(...query)).hits.map(({ label }) => label);
  expect((await search("tab\\tand 'q")).hits).toMatchObject([{ label: "tab\\x09and 'q", address: '0x10012', offset: 0x12 }]);
  expect(await labels('[a-z]+')).toEqual(['a', 'tab', 'and', 'quotes', 'then', 'b']);
  expect(await labels('[a-z]+', { reverse: true, start: '0x10012', end: '0x10023' })).toEqual(['quotes', 'and', 'tab']);
  expect(await labels('[a-z]', { alignment: 16 })).toEqual(['a', 's']);
  expect(await labels('b*')).toEqual(['b', 'b']);
  await expect(search('quotes[a-z')).rejects.toThrow('This expression is not valid: missing terminating ] for character class (character 10).');
  await expect(search('a\tb')).rejects.toThrow('Write control characters as escapes');
});

withEngine('ends an expression with too many matches and goes on from there', async ({ onTestFinished }) => {
  const data = new Uint8Array(0x10000).map((_, i) => (i % 4 ? 0x61 : 0x20));
  const session = await opened(onTestFinished, { name: 'rom', data, target: rom });
  const everywhere = Array.from({ length: 0x4000 }, (_, i) => hex(0x10001 + 4 * i));
  for (const reverse of [false, true]) {
    const seen: string[] = [];
    let next: string | undefined;
    do {
      const part = await found(session, { text: 'aaa', kind: 'regex' }, { reverse, [reverse ? 'end' : 'start']: next });
      next = part.next;
      seen.push(...places(part.hits as { address: string }[]));
      expect(part).toMatchObject(next ? { state: 'partial', message: `Searched ${reverse ? 'down' : 'up'} to ${next}.`, total: PAGE_HITS }
        : { state: 'complete', message: undefined, total: part.hits.length });
    } while (next);
    expect(seen).toEqual(reverse ? everywhere.reverse() : everywhere);
  }
});

it('searches a part of a very large map and tells where the rest is', async () => {
  const map = { id: 1, fd: 3, delta: 0, from: 0x1000, to: 0x1000 + 2 ** 40, perm: 'rw-', name: 'mmap.LOAD1' };
  const read = (command: string) => ({ output: command === 'omlj' ? JSON.stringify([map]) : '[]', log: '' });
  const search = { pattern: { text: 'key', kind: 'regex' as const } };
  expect(await searchMapped(read, search, false)).toMatchObject({ state: 'partial', next: hex(map.from + 2 ** 26) });
  expect(await searchMapped(read, { ...search, reverse: true }, false)).toMatchObject({ state: 'partial', next: hex(map.to - 2 ** 26) });
});

it('goes on until something is found when someone watches the search', async () => {
  const MiB = 2 ** 20;
  const map = { id: 1, fd: 3, delta: 0, from: 0, to: 2 ** 40, perm: 'rw-', name: 'mmap.LOAD1' };
  const [text, bytes] = [100 * MiB + 5, 300 * MiB + 7];
  const read = (command: string) => {
    const [, size, at] = /@! (\d+) @ (0x[0-9a-f]+)/.exec(command) ?? [];
    const [, from, to] = /search\.from=(\w+),search\.to=(\w+)/.exec(command) ?? [];
    const row = Number(from) <= text && text < Number(to) ? [{ address: text, size: 3 }] : [];
    const image = size ? Array(Number(size)).fill('\0') : [];
    if (image[bytes - Number(at)]) image[bytes - Number(at)] = 'A';
    return { output: command === 'omlj' ? JSON.stringify([map]) : size ? btoa(image.join('')) : JSON.stringify(row), log: '' };
  };
  for (const [pattern, place] of [[{ text: 'key', kind: 'regex' }, text], [{ text: '41', kind: 'hex' }, bytes]] as const) {
    expect(await searchMapped(read, { pattern }, false)).toMatchObject({ total: 0, state: 'partial' });
    const { hits, next, state } = await searchMapped(read, { pattern }, false, { patient: true });
    expect([hits.map(({ address }) => Number(address)), state]).toEqual([[place], 'partial']);
    expect(Number(next)).toBeGreaterThan(place);
    expect(Number(next)).toBeLessThan(place + 2 * MiB);
  }
});

it('tells how much of the mapped memory a search has gone through', async () => {
  const MiB = 2 ** 20;
  const map = (id: number, from: number, size: number) => ({ id, fd: 3, delta: 0, from, to: from + size, perm: 'r--', name: 'map' });
  const maps = [map(1, 0, 3 * MiB), map(2, 2 ** 32, 2 * MiB)];
  const read = (command: string) => ({
    output: command === 'omlj' ? JSON.stringify(maps) : command.startsWith('p6e') ? btoa('\0'.repeat(Number(/@! (\d+)/.exec(command)![1]))) : '[]', log: '',
  });
  for (const pattern of [{ text: '4142', kind: 'hex' as const }, { text: 'key', kind: 'regex' as const }]) {
    const told: number[][] = [];
    await searchMapped(read, { pattern }, false, { progress: (done, all) => { told.push([done, all]); } });
    const [last] = told.slice(-1);
    expect(told.length, pattern.kind).toBeGreaterThan(3);
    expect(told.every(([done, all], i) => all === 5 * MiB && done > (told[i - 1]?.[0] ?? 0)), JSON.stringify(told)).toBe(true);
    expect(last[0]).toBeLessThan(5 * MiB);
  }
});

withEngine('finds dense text after sparse bytes with a small output limit', async ({ onTestFinished }) => {
  const sparse = 0x14000;
  const data = new Uint8Array(sparse + 0x10000);
  for (let i = sparse; i < data.length; i += 8) data.set([0x61, 0x62], i);
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'rom', data, target: rom }, { deferAnalysis: true, enableCache: false, maxOutputBytes: 1 << 18 });
  const { hits, state } = await found(session, { text: 'ab', kind: 'regex' });
  expect(state).toBe('complete');
  expect(places(hits as { address: string }[])).toEqual(Array.from({ length: 0x2000 }, (_, i) => hex(0x10000 + sparse + 8 * i)));
});

async function everything(session: Session, search: RecordSearch) {
  const hits: SearchHit[] = [];
  let next: string | undefined;
  let parts = 0;
  do {
    const part = await session.searchRecords({ ...search, continueFrom: next });
    hits.push(...part.hits);
    next = part.next;
    parts++;
  } while (next);
  return { hits, parts };
}

parity('finds an instruction in all functions like native in each of them', async ({ onTestFinished }) => {
  const path = resolve(fixtures!, 'debug-pie');
  const [functions, listings] = reference(path, ['aa;aflq', 'pdfj @@F']);
  const wanted = new Map<string, string>();
  const ordered = functions.split('\n').map(line => line.split(' ')).sort(([a], [b]) => Number(a) - Number(b));
  const listing = new Map(listings.split('\n').map(parseNativeJson).map(({ addr, ops }) => [hex(addr), ops]));
  for (const [start, name] of ordered) {
    for (const { offset, disasm } of listing.get(hex(start)) as { offset: number; disasm: string }[]) {
      if (disasm.includes('lea') && !wanted.has(hex(offset))) wanted.set(hex(offset), name);
    }
  }
  expect(new Set(wanted.values()).size).toBeGreaterThan(2);

  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'debug-pie', data: fixture('debug-pie') }, { deferAnalysis: true, analysisDepth: 1, enableCache: false });
  const search: RecordSearch = { domain: 'instructions', query: 'lea' };
  expect(await session.searchRecords(search)).toMatchObject({ total: 0, hits: [], state: 'not-analyzed', message: expect.stringContaining('Analyze it first.') });
  await session.startAnalysisJob();
  const whole = await everything(session, search);
  expect(whole.hits.map(hit => [hit.address, hit.function])).toEqual([...wanted]);
  const pieces = await everything(session, { ...search, pageSize: 2 });
  expect(pieces.hits).toEqual(whole.hits);
  expect(pieces.parts).toBeGreaterThanOrEqual(wanted.size / 2);
  expect((await everything(session, { ...search, reverse: true, pageSize: 3 })).hits.map(({ address }) => address).sort()).toEqual([...wanted.keys()].sort());

  const [start, end] = [whole.hits[1].address!, whole.hits[3].address!];
  expect((await everything(session, { ...search, start, end })).hits).toEqual(whole.hits.slice(1, 3));

  let asked = 0;
  await expect(session.searchRecords(search, () => ++asked > 1)).rejects.toThrow('Search cancelled');
  expect((await session.searchRecords({ domain: 'functions', query: 'main', exact: true })).total).toBe(1);
});

it('goes on after a function whose listing is too long', async () => {
  const run = (command: string) => {
    if (command === 'aflq') return '0x00000010 first\n0x00000020 huge\n0x00000030 last';
    const at = Number(command.split('@ ')[1]);
    if (command.startsWith('afbj')) return JSON.stringify([{ addr: at, size: 4 }]);
    if (at === 0x20) throw new OutputTooLarge('Command output was truncated (9 bytes).');
    return JSON.stringify({ addr: at, ops: [{ offset: at, disasm: 'push rbp', type: 'push' }] });
  };
  const search: RecordSearch = { domain: 'instructions', query: 'push' };
  const part = await findRecords(run, search, { milliseconds: 1000 });
  expect(part).toMatchObject({ total: 1, state: 'partial', message: 'The listing of huge is too long, so it was not searched.', next: '0x30' });
  expect(await findRecords(run, { ...search, continueFrom: part.next }, { milliseconds: 1000 })).toMatchObject({
    total: 1, hits: [{ address: '0x30', function: 'last' }], state: 'complete',
  });
});

withEngine('tells a search without matches from one before the analysis', async ({ onTestFinished }) => {
  const session = await opened(onTestFinished, { name: 'tiny', data: fixture('tiny') });
  const search = async (query: string, domain: RecordSearch['domain'], functionAddress?: Address) => {
    const { total, state } = await session.searchRecords({ domain, query, functionAddress });
    return [total, state];
  };
  for (const domain of ['functions', 'references', 'instructions'] as const) expect(await search('main', domain)).toEqual([0, 'not-analyzed']);
  expect(await search('push', 'instructions', '0x401115')).toEqual([0, 'not-analyzed']);
  expect(session.getXrefs('0x401115').note).toMatch(/not analyzed yet/);
  expect(await search('main', 'symbols')).toEqual([2, 'complete']);
  await session.executeCommand('af main @ 0x401115;af+ empty @ 0x401130');
  expect(await search('main', 'functions')).toEqual([1, 'complete']);
  expect(await search('push', 'instructions')).toEqual([2, 'complete']);
  expect(await search('nothing', 'functions')).toEqual([0, 'complete']);
  await expect(search('push', 'instructions', '0x401000')).rejects.toThrow('No function contains this address.');
});

withEngine('says when only a part of the strings was searched', async ({ onTestFinished }) => {
  const data = new Uint8Array(automaticScanBytes + 0x100);
  data.set(fixture('tiny'));
  data.set(encoded('only at the end', 'utf8'), automaticScanBytes);
  const session = await opened(onTestFinished, { name: 'tiny', data });
  const search = async (whole?: boolean) => session.searchRecords({ domain: 'strings', query: 'only at the end', whole });
  expect(await search()).toMatchObject({ total: 0, state: 'partial', message: 'Only strings in data sections were searched.' });
  expect(await search(true)).toMatchObject({ total: 1, state: 'complete', hits: [{ offset: automaticScanBytes }] });
  session.reloadReport('strings');
  expect(await search()).toMatchObject({ total: 1, state: 'complete' });
  session.setWriteMode(true);
  session.patchFile(automaticScanBytes, '4f');
  expect(await search()).toMatchObject({ total: 1, state: 'partial', message: 'The file changed after this report was read.' });
});

withEngine('a search for symbols says that their names are from before a change', async ({ onTestFinished }) => {
  const data = fixture('tiny');
  const session = await opened(onTestFinished, { name: 'tiny', data });
  const search = async (query: string) => session.searchRecords({ domain: 'symbols', query, exact: true });
  expect(await search('main')).toMatchObject({ total: 1, state: 'complete' });
  session.setWriteMode(true);
  session.patchFile(Buffer.from(data).lastIndexOf('\0main\0') + 1, '6e');
  expect(await search('main')).toMatchObject({ total: 1, state: 'partial', message: expect.stringContaining('Reload them in the explorer') });
  session.reloadReport('sections');
  expect(await search('main')).toMatchObject({ total: 0, state: 'complete' });
  expect(await search('nain')).toMatchObject({ total: 1, state: 'complete' });
});

withEngine('the page hears that a change made a report old', async ({ onTestFinished }) => {
  const session = await opened(onTestFinished, { name: 'tiny', data: fixture('tiny') });
  const [sender, receiver] = [new ListSender(), new ListReceiver()];
  const reports = () => {
    const { parts, message } = sender.cut({ analysis: session.snapshotAnalysis()! });
    parts.forEach(part => receiver.add(part));
    return receiver.join(message).analysis.reports!;
  };
  expect(reports().strings).toMatchObject({ status: 'ready' });
  session.setWriteMode(true);
  session.patchFile(8, '5a');
  for (const name of ['strings', 'sections', 'imports'] as const) expect(reports()[name]).toMatchObject({ status: 'stale' });
});
