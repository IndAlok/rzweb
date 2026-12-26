import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { EngineData, appliesSignatures, dataCache, signatureNames } from '../engineData';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const files = { 'sigdb/elf/x86/64/libc.sig': 'libc', 'sigdb/elf/x86/64/libstdc++.sig': 'libstdc++', 'sigdb/elf/x86/32/libc.sig': 'libc32', 'sigdb/pe/x86/64/crt.sig': 'crt' };
const names = Object.keys(files);
const later = Object.fromEntries(Object.entries(files).map(([name, text]) => [name, { bytes: text.length, sha256: digest(text) }]));
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const [libc] = names;
const server = (places: Record<string, string[]>) => vi.fn(async (url: RequestInfo | URL) => {
  const [, place, name] = /^\/(\w+)\/data\/(\w+)$/.exec(String(url))!;
  const found = places[place]?.find(content => digest(content) === name);
  if (!places[place]) throw new TypeError('Failed to fetch');
  return new Response(found, { status: found === undefined ? 404 : 200 });
});
const never = () => false;
const quiet = () => {};
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('knows the commands that apply signatures and the files they open', () => {
  for (const command of ['aaa', 'aaaa', 's 0;aaa', 'aa\naaa', 'aaa @ main', 'Fa', 'Fa elf/x86', 'Fs /a.sig']) expect(appliesSignatures(command), command).toBe(true);
  for (const command of ['aa', 'aac', 'afl', 'Fl', 'aaaaa', '?e faaa', 'pd']) expect(appliesSignatures(command), command).toBe(false);
  const target = { bin: 'elf', arch: 'x86', bits: '64', cxx: false };
  expect(signatureNames('aaa', names, target)).toEqual([libc]);
  expect(signatureNames('aaa', names, { ...target, cxx: true })).toEqual(names.slice(0, 2));
  expect(signatureNames('aaa', names, { ...target, bin: 'coff' })).toEqual([names[3]]);
  expect(signatureNames('Fa x86/32', names, { ...target, arch: 'arm' })).toEqual([names[2]]);
});

it('loads files before a command, says how far it is and asks the next place for what one lacks', async () => {
  const request = server({ mirror: Object.values(files) });
  const data = new EngineData(['/away/data', '/mirror/data'], later, request);
  const progress = vi.fn();
  await data.load(names, never, progress);
  expect(progress).toHaveBeenLastCalledWith(22, 22);
  for (const [name, content] of Object.entries(files)) expect(text(data.read(digest(content))), name).toBe(content);
});

it('asks with the fetch of the browser, which refuses to be a method of something else', async () => {
  const answer = server({ away: Object.values(files) });
  vi.stubGlobal('fetch', function (this: unknown, url: string) {
    if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
    return answer(url);
  });
  const data = new EngineData(['/away/data'], later);
  await data.load([libc], never, quiet);
  expect(text(data.read(digest('libc')))).toBe('libc');
});

it('keeps the files for a page without a connection and removes those of an earlier engine', async () => {
  const kept = new Map<string, Uint8Array<ArrayBuffer>>([['/site/data/' + 'a'.repeat(64), new Uint8Array(1)]]);
  const open = vi.fn(async () => ({
    match: async (url: string) => kept.has(url) ? new Response(kept.get(url)) : undefined,
    put: async (url: string, response: Response) => { kept.set(url, new Uint8Array(await response.arrayBuffer())); },
    keys: async () => [...kept.keys()].map(url => ({ url })),
    delete: async (url: string) => kept.delete(url),
  }));
  vi.stubGlobal('caches', { open });
  await new EngineData(['/site/data'], later, server({ site: Object.values(files) })).load([libc], never, quiet);
  expect(open).toHaveBeenCalledWith(dataCache);
  expect([...kept.keys()]).toEqual(['/site/data/' + digest('libc')]);
  const offline = new EngineData(['/site/data'], later, server({}));
  await offline.load([libc], never, quiet);
  expect(text(offline.read(digest('libc')))).toBe('libc');
  // a damaged copy is not used.
  kept.set('/site/data/' + digest('libc'), new Uint8Array(4));
  await offline.load([], never, quiet);
  offline.release();
  await offline.load([libc], never, quiet);
  expect(() => offline.read(digest('libc'))).toThrow('damaged');
});

it('says why a file is missing, once it was asked for, and stops when a person wants that', async () => {
  const data = new EngineData(['/site/data'], later, server({ site: [] }));
  await data.load([libc], never, quiet);
  expect(() => data.read(digest('libc'))).toThrow('HTTP 404');
  const away = new EngineData(['/site/data'], later, server({}));
  await away.load([libc], never, quiet);
  expect(() => away.read(digest('libc'))).toThrow('the server cannot be reached');
  vi.useFakeTimers();
  const waiting: typeof fetch = (_, init) => new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)));
  let stop = false;
  const slow = new EngineData(['/site/data'], later, waiting);
  const stopped = slow.load([libc], () => stop, quiet);
  stop = true;
  await vi.advanceTimersByTimeAsync(200);
  await stopped;
  expect(() => slow.read(digest('libc'))).toThrow('stopped');
  const silent = slow.load([libc], never, quiet);
  await vi.advanceTimersByTimeAsync(21_000);
  await silent;
  expect(() => slow.read(digest('libc'))).toThrow('does not answer');
});

it('reads what was not foreseen at once and checks it', () => {
  const answers: Record<string, string> = { ['/mirror/data/' + digest('crt')]: 'crt', ['/site/data/' + digest('libc')]: 'other' };
  vi.stubGlobal('XMLHttpRequest', class {
    url = ''; status = 0; response?: ArrayBuffer; responseType = '';
    open(_: string, url: string, later: boolean) { expect(later).toBe(false); this.url = url; }
    send() {
      const answer = answers[this.url];
      this.status = answer === undefined ? 404 : 200;
      this.response = new TextEncoder().encode(answer ?? '').buffer as ArrayBuffer;
    }
  });
  const data = new EngineData(['/site/data', '/mirror/data']);
  expect(text(data.read(digest('crt')))).toBe('crt');
  expect(() => data.read(digest('libc'))).toThrow('it arrived damaged');
});
