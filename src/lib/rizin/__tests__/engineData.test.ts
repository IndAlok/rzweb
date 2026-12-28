import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { tooOld, unreadFile, unreadNotices } from '../../../../mcp/src/unread';
import { EngineData, appliesSignatures, dataCache, ghidraNames, pluginFile, retdecNames, signatureBits, signatureNames, startedPlugins, startsKeystone } from '../engineData';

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
beforeEach(() => { vi.stubGlobal('location', new URL('https://rz.example/analyze')); });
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

it('knows the commands that start a plugin with a file of its own, and the files of a processor', () => {
  const plugins = [{ name: 'ghidra', commands: ['pdg', 'pdgj', 'pdg*'] }, { name: 'jsdec', commands: ['pdd'] }, { name: 'svd', commands: ['svd'] }];
  const files = ['plugins/ghidra.so', 'plugins/ghidra-js.so', 'plugins/jsdec.so', 'ghidra/x86-64.sla', 'ghidra/x86-64.pspec', 'ghidra/x86-64-gcc.cspec', 'ghidra/x86-64-win.cspec', 'ghidra/ARM8_le.sla'];
  const started = (source: string) => startedPlugins(source, plugins, files);
  for (const command of ['pdg', 's main;pdgj', 'pdg* @ main', 'aa\npdg', "return rz.cmd('pdgj')"]) expect(started(command), command).toEqual(['ghidra']);
  expect(started('pdg;pdd')).toEqual(['ghidra', 'jsdec']);
  for (const command of ['pd', 'pdga2', 'svd', 'afn a.pdg', 'xpdg']) expect(started(command), command).toEqual([]);
  expect([pluginFile('ghidra', files, true), pluginFile('ghidra', files, false), pluginFile('jsdec', files, false)]).toEqual(['plugins/ghidra.so', 'plugins/ghidra-js.so', 'plugins/jsdec.so']);
  const list = `<language_definitions><language processor="x86" slafile="x86-64.sla"
    processorspec="x86-64.pspec" manualindexfile="x86.idx" id="x86:LE:64:default"><description>x</description>
    <compiler name="Visual Studio" spec="x86-64-win.cspec" id="windows"/><compiler name="gcc" spec="x86-64-gcc.cspec" id="gcc"/></language></language_definitions>`;
  expect(ghidraNames('x86:LE:64:default:gcc', ['', list], files)).toEqual(['ghidra/x86-64.sla', 'ghidra/x86-64.pspec', 'ghidra/x86-64-gcc.cspec']);
  expect(ghidraNames('x86:LE:64:default:', [list], files).at(2)).toBe('ghidra/x86-64-win.cspec');
  for (const id of ['', 'ARM:LE:32:v8', 'ghidra']) expect(ghidraNames(id, [list], files)).toEqual([]);
});

it('knows the programs beside the engine, what starts them and what they read', () => {
  const plugins = [{ name: 'goresym', commands: ['goresym', 'goresym*'] }, { name: 'keystone', commands: [] }, { name: 'retdec', commands: ['pdz', 'pdzj'] }];
  const files = ['plugins/goresym.wasm', 'plugins/keystone.wasm', 'plugins/retdec.wasm', 'plugins/retdec-js.wasm',
    ...['cstdlib.json', 'linux.json', 'windows.json', 'windrivers.json', 'arm.json', 'arm.ord', 'x86.ord'].map(name => 'retdec/' + name)];
  expect(startedPlugins('aa;goresym', plugins, files)).toEqual(['goresym']);
  expect(startedPlugins('pdzj @ main', plugins, files)).toEqual(['retdec']);
  for (const command of ['', 'pa nop', 'afl']) expect(startedPlugins(command, plugins, files), command).toEqual([]);
  expect([pluginFile('keystone', files, false), pluginFile('retdec', files, true), pluginFile('retdec', files, false)])
    .toEqual(['plugins/keystone.wasm', 'plugins/retdec.wasm', 'plugins/retdec-js.wasm']);

  const x86 = { arch: 'x86', assembler: '', syntax: 'intel' };
  for (const command of ['pa nop', 's main;wa nop', '"wai nop"', '/a nop', 'pae nop']) {
    expect(startsKeystone(command, { ...x86, arch: 'ppc' }), command).toBe(true);
    expect(startsKeystone(command, x86), command).toBe(false);
  }
  for (const change of [{ assembler: 'x86.ks' }, { syntax: 'att' }]) expect(startsKeystone('pa nop', { ...x86, ...change })).toBe(true);
  for (const command of ['e asm.assembler=x86.ks;pa nop', 'pa nop @a:sparc:32']) expect(startsKeystone(command, x86), command).toBe(true);
  for (const command of ['pad 90', 'pd', 'wao nop', 'e asm.assembler=x86.ks']) expect(startsKeystone(command, { ...x86, arch: 'ppc' }), command).toBe(false);

  const read = (bin: string | undefined, arch: string, bits: string, driver = false) => retdecNames(files, { bin, arch, bits, driver }).map(name => name.slice(7)).join(' ');
  expect(read('elf', 'x86', '64')).toBe('cstdlib.json linux.json');
  expect(read('mach0', 'arm', '64')).toBe('cstdlib.json linux.json');
  expect(read('elf', 'arm', '16')).toBe('cstdlib.json linux.json arm.json');
  expect(read('pe', 'x86', '32', true)).toBe('cstdlib.json windows.json windrivers.json x86.ord');
  expect(read(undefined, 'mips', '32')).toBe('cstdlib.json');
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
  kept.set('/site/data/' + digest('libc'), new Uint8Array(4));
  await offline.load([], never, quiet);
  offline.release();
  await offline.load([libc], never, quiet);
  expect(() => offline.read(digest('libc'))).toThrow('damaged');
  const online = new EngineData(['/site/data'], later, server({ site: Object.values(files) }));
  await online.load([libc], never, quiet);
  expect(text(kept.get('/site/data/' + digest('libc'))!)).toBe('libc');
  kept.set('/site/data/' + digest('libc'), new Uint8Array(4));
  vi.stubGlobal('XMLHttpRequest', class { status = 200; response = new TextEncoder().encode('libc').buffer; open() {} send() {} });
  await online.release();
  online.read(digest('libc'));
  await online.release();
  expect(text(kept.get('/site/data/' + digest('libc'))!)).toBe('libc');
});

it('asks again when the connection breaks inside a file, three times at most, and counts its bytes once', async () => {
  const broken = () => {
    const parts = [new TextEncoder().encode('li')];
    return new Response(new ReadableStream({
      pull(controller) {
        const part = parts.shift();
        if (part) controller.enqueue(part);
        else controller.error(new TypeError('network error'));
      },
    }, { highWaterMark: 0 }));
  };
  for (const breaks of [2, 3]) {
    let asked = 0;
    const data = new EngineData(['/site/data'], later, async (_, init) => {
      if (init?.redirect === 'manual') return new Response(null, { status: 404 });
      return asked++ < breaks ? broken() : new Response('libc');
    });
    const progress = vi.fn();
    await data.load([libc], never, progress);
    expect(asked).toBe(3);
    if (breaks === 2) {
      expect(text(data.read(digest('libc')))).toBe('libc');
      expect(progress.mock.calls.map(([done]) => done)).toEqual([2, 0, 2, 0, 4]);
    } else expect(() => data.read(digest('libc'))).toThrow('the server cannot be reached');
  }
});

it('says why a file is missing, once it was asked for, and stops when a person wants that', async () => {
  const data = new EngineData(['/site/data'], later, server({ site: [] }));
  await data.load([libc], never, quiet);
  expect(() => data.read(digest('libc'))).toThrow('the file is missing on this site');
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

it.each(['open', 'match', 'put', 'keys'])('stops when a person wants that, also while the browser does not answer to %s', async silent => {
  const store = { match: async () => undefined, put: async () => {}, keys: async () => [], [silent]: () => new Promise(() => {}) };
  vi.stubGlobal('caches', { open: async () => store, ...silent === 'open' && { open: store.open } });
  vi.useFakeTimers();
  let stop = false, ended = false;
  void new EngineData(['/site/data'], later, server({ site: Object.values(files) })).load([libc], () => stop, quiet).then(() => { ended = true; });
  await vi.advanceTimersByTimeAsync(1000);
  expect(ended).toBe(false);
  stop = true;
  await vi.advanceTimersByTimeAsync(200);
  expect(ended).toBe(true);
});

it('holds a lock while it loads, and names it only to its own site', async () => {
  const held = new Set<string>();
  vi.stubGlobal('navigator', { locks: { request: async (name: string, _: object, run: () => Promise<void>) => {
    held.add(name);
    await run();
    held.delete(name);
  } } });
  let stop = false;
  const sent: [string, string | null][] = [];
  const data = new EngineData(['/site/data', 'https://mirror.example/data'], later, async (url, init) => {
    const name = new Headers(init?.headers).get('X-Rzweb-Load');
    sent.push([String(url).replace(/\w+$/, ''), name && held.has(name) ? 'held' : name]);
    return String(url).startsWith('/site/') ? new Response(null, { status: 404 }) : new Promise(() => {});
  });
  const loaded = data.load([libc], () => stop, quiet);
  await vi.waitFor(() => expect(sent).toEqual([['/site/data/', 'held'], ['https://mirror.example/data/', null]]));
  stop = true;
  await loaded;
  expect(held.size).toBe(0);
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

it('takes the signatures for the bits of the program, not for those of the current instruction', () => {
  expect(signatureBits('arm', '16', { arch: 'arm', bits: 16, class: 'PE32' })).toBe('32');
  expect(signatureBits('arm', '16', { arch: 'arm', bits: 16, class: 'ELF32' })).toBe('32');
  expect(signatureBits('arm', '16', { arch: 'arm', bits: 64, class: 'ELF64' })).toBe('64');
  expect(signatureBits('mips', '64', { arch: 'mips', bits: 64, class: 'PE32' })).toBe('32');
  expect(signatureBits('mips', '64', { arch: 'mips', bits: 64, class: 'ELF64' })).toBe('64');
  expect(signatureBits('arm', '32', { arch: 'x86', bits: 64 })).toBe('32');
  expect(signatureBits('x86', '64', {})).toBe('64');
});

it.each([
  ['a missing file', async () => new Response('', { status: 404 }), 'the file is missing on this site', 'Reload the page'],
  ['the start page of the site', async () => new Response('<!doctype html><div id="root">'), 'the file is missing on this site', 'Reload the page'],
  ['the page of a network', async () => new Response('<html>Welcome'), 'the network asks for a sign-in', 'Sign in to the network'],
  ['a network that leads elsewhere', async (_: unknown, init?: RequestInit) => {
    if (init?.redirect === 'manual') return Object.defineProperty(new Response(), 'type', { value: 'opaqueredirect' });
    throw new TypeError('Failed to fetch');
  }, 'the network asks for a sign-in', 'Sign in to the network'],
  ['a busy server', async () => new Response('', { status: 503 }), 'the server answered 503', 'Wait a little'],
  ['other bytes', async () => new Response('lib'), 'it arrived damaged', 'Reload the page or use another connection'],
  ['too little memory', async () => { throw new RangeError('Array buffer allocation failed'); }, 'there is too little memory for it', 'Close other files and tabs'],
  ['no connection', async () => { throw new TypeError('Failed to fetch'); }, 'the server cannot be reached', 'Connect to the internet'],
] as [string, typeof fetch, string, string][])('gives the reason and the advice for %s', async (_, request, message, advice) => {
  const data = new EngineData(['/site/data'], later, request);
  await data.load([libc], never, quiet);
  expect(() => data.read(digest('libc'))).toThrow(expect.objectContaining({ message, advice }));
});

it('says that the browser is too old for a plugin, and does not load it again', async () => {
  const wasm = '\0asm', data = '{}';
  const own = { 'plugins/retdec-js.wasm': { bytes: 5, sha256: digest(wasm + '!') }, 'retdec/cstdlib.json': { bytes: 2, sha256: digest(data) } };
  const request = server({ site: [wasm + '!', data] });
  const engine = new EngineData(['/site/data'], own, request);
  // safari 14 rejects memory.fill and so the plugin using it.
  const validate = vi.spyOn(WebAssembly, 'validate').mockReturnValue(false);
  try {
    for (let i = 0; i < 2; i++) await engine.load(Object.keys(own), never, quiet);
  } finally {
    validate.mockRestore();
  }
  expect(request).toHaveBeenCalledTimes(2);
  expect(() => engine.read(digest(wasm + '!'))).toThrow('this browser is too old for it');
  expect(text(engine.read(digest(data)))).toBe(data);
  expect(unreadNotices([unreadFile('plugins/retdec-js.wasm', tooOld())])).toEqual([expect.objectContaining({
    message: 'The decompiler RetDec cannot be used, because this browser is too old for it.', detail: 'Use Safari 15 or newer, Chrome or Firefox.',
  })]);
});

it('knows a browser that has everything that plugins need', async () => {
  const own = { 'plugins/yara.so': { bytes: 5, sha256: digest('yara!') } };
  const engine = new EngineData(['/site/data'], own, server({ site: ['yara!'] }));
  await engine.load(Object.keys(own), never, quiet);
  expect(text(engine.read(digest('yara!')))).toBe('yara!');
});
