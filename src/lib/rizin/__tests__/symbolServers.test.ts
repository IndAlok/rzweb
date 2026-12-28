import { afterEach, expect, it, vi } from 'vitest';
import { useSettingsStore } from '../../../stores/settingsStore';
import { FileBytes } from '../../../../mcp/src/fileBytes';
import { debugFilesAt, debugQuery, findDebug, loadDebug, NoAnswer, serverAddress } from '../../../../mcp/src/symbolServers';

const query = { kind: 'pdb', id: 'ABC1', name: 'a b.pdb' } as const;
const never = new AbortController().signal;
const answers = (...given: (Response | Error)[]) => {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (address: string) => {
    asked.push(address);
    const next = given.shift()!;
    if (next instanceof Error) throw next;
    return next;
  });
  return asked;
};
afterEach(() => vi.unstubAllGlobals());

it('takes only the address of a server', () => {
  expect(serverAddress(' https://symbols.test/store// ')).toBe('https://symbols.test/store');
  for (const text of ['', 'symbols.test', 'ftp://symbols.test', 'file:///etc']) expect(() => serverAddress(text)).toThrow('begins with https:// or http://');
  for (const text of ['https://' + 'me:secret' + '@symbols.test', 'https://symbols.test/?key=1', 'https://symbols.test/#a']) expect(() => serverAddress(text)).toThrow('has no password');
});

it('says why a program has no debug file on a server', () => {
  const program = (bytes: number[]) => FileBytes.of(new Uint8Array([...bytes, ...new Array(600).fill(0)]));
  expect(() => debugQuery(program([0xcf, 0xfa, 0xed, 0xfe]))).toThrow('ELF and PE programs only');
  expect(() => debugQuery(program([1, 2, 3, 4]))).toThrow('ELF and PE programs only');
});

it('asks for a pdb and then for its compressed form', async () => {
  const [plain, packed] = debugFilesAt('https://symbols.test', query).map(({ address }) => address);
  expect([plain, packed]).toEqual(['https://symbols.test/a%20b.pdb/ABC1/a%20b.pdb', 'https://symbols.test/a%20b.pdb/ABC1/a%20b.pd_']);
  const asked = answers(new Response('', { status: 404 }), new Response('packed', { headers: { 'content-length': '6' } }));
  expect(await findDebug('https://symbols.test', query, never)).toEqual({ name: 'a b.pd_', address: packed, size: 6 });
  expect(asked).toEqual([plain, packed]);
});

it('tells an answer that never came from one that says no', async () => {
  answers(new TypeError('Failed to fetch'), new Response('', { status: 503 }), new Response('', { status: 404 }), new Response('', { status: 410 }));
  const ask = () => findDebug('https://symbols.test', query, never).catch(error => error);
  expect(await ask()).toBeInstanceOf(NoAnswer);
  expect(await ask()).not.toBeInstanceOf(NoAnswer);
  expect((await ask()).message).toBe('symbols.test has no debug file of this build.');
});

it('gives up a server that goes silent, and stops when it is told to', async () => {
  vi.stubGlobal('fetch', (_: string, { signal }: RequestInit) => new Promise((_, fail) => signal!.addEventListener('abort', () => fail(new Error('aborted')))));
  await expect(findDebug('https://symbols.test', query, never, 20)).rejects.toThrow('has sent nothing for 0.02 seconds');
  const stop = new AbortController();
  const asked = findDebug('https://symbols.test', query, stop.signal);
  stop.abort();
  await expect(asked).rejects.toHaveProperty('name', 'AbortError');
});

it('reports the progress and refuses an answer that ended too early', async () => {
  const found = { address: 'https://symbols.test/a', name: 'a', size: 4 };
  const body = () => new ReadableStream({ start(stream) { stream.enqueue(new Uint8Array([1, 2])); stream.enqueue(new Uint8Array([3, 4])); stream.close(); } });
  answers(new Response(body(), { headers: { 'content-length': '4' } }), new Response(body(), { headers: { 'content-length': '9' } }), new Response(body()));
  const seen: unknown[] = [];
  expect(await loadDebug(found, never, (done, size) => seen.push([done, size]))).toEqual(new Uint8Array([1, 2, 3, 4]));
  expect(seen).toEqual([[2, 4], [4, 4]]);
  await expect(loadDebug(found, never, () => {})).rejects.toThrow('was cut off after 4 bytes of 9 bytes. Try again.');
  expect(await loadDebug(found, never, () => {})).toHaveLength(4);
});

it('keeps a changed address until the settings are reset', () => {
  const { setSymbolServer, resetSettings } = useSettingsStore.getState();
  setSymbolServer('elf', 'https://symbols.test');
  expect(useSettingsStore.getState().symbolServers).toEqual({ elf: 'https://symbols.test' });
  resetSettings();
  expect(useSettingsStore.getState().symbolServers).toEqual({});
});
