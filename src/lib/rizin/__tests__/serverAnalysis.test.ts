import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { afterAll, beforeAll, expect, it, onTestFinished, vi } from 'vitest';
import { readRecord, replaceRecord, emptyRecord } from '../../../../mcp/src/analysisRecord';
import { projectKey, readSection } from '../../../../mcp/src/revision';
import type { RawTarget } from '../../../../mcp/src/target';
import { newKey } from '../../../../mcp/src/host/accountKey';
import { deleteAccount, deleteFile, keptDays, sendFile, serverFiles } from '../../server/account';
import { analyzeOnline, type OnlineProgress } from '../../server/analysis';
import { onlineServer, serverState } from '../../server/client';
import { endLink, fetchShared, openShared, readShareLink, sealShared, shareProject } from '../../server/sharing';
import { createContext, getContext, listRevisionMeta, saveMarks } from '../contextStore';
import { readProject } from '../projectBundle';
import type { RizinInstance } from '../RizinInstance';
import type { RizinSession } from '../rizinSession';
import { downloaded, fixture, fixtures, runtime, startSession } from './engine';

// the real server, as npm --prefix mcp run build leaves it.
const program = resolve('mcp/dist/host/index.js');
const withServer = it.skipIf(!runtime || !fixtures || !existsSync(program));
const folder = mkdtempSync(join(tmpdir(), 'rzweb-server-'));
let server: ReturnType<typeof spawn> | undefined;

beforeAll(async () => {
  if (!runtime || !fixtures || !existsSync(program)) return;
  const config = join(folder, 'config.json');
  writeFileSync(config, JSON.stringify({ listen: 0, store: join(folder, 'store'), limits: { disk_reserve_mb: 0, jobs_per_day: 100 } }));
  server = spawn(process.execPath, [program, '--config', config], { stdio: ['ignore', 'pipe', 'inherit'] });
  for await (const line of createInterface(server.stdout!)) {
    vi.stubEnv('VITE_ONLINE_SERVER_URL', 'http://127.0.0.1:' + JSON.parse(line).listen);
    break;
  }
});
afterAll(() => {
  server?.kill();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

const page = (session: RizinSession) => ({
  exportForAnalysis: async () => ({ data: await session.exportForAnalysis(), runtimeKey: session.runtimeKey }),
  takeAnalysis: (project: Uint8Array, depth: number, wanted: number) => session.takeAnalysis(project, depth, wanted),
});

async function analyze(session: RizinSession, depth: number, meanwhile?: () => Promise<unknown>) {
  const seen: string[] = [];
  const result = await analyzeOnline(page(session), { depth }, {
    signal: new AbortController().signal,
    onProgress: progress => {
      if (!seen.length) waits = Promise.resolve(meanwhile?.());
      seen.push(progress.state);
    },
  });
  expect(seen[0]).toBe('sending');
  return result;
}
let waits: Promise<unknown> = Promise.resolve();

async function open(name: string, target?: RawTarget) {
  const context = await createContext({ name: 'my private name.bin', data: fixture(name), target });
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: context.name, data: fixture(name), target }, { contextId: context.id, enableCache: false, deferAnalysis: true, analysisDepth: 2 });
  return { session, context };
}

const work = (project: Uint8Array) => projectKey(replaceRecord(project, emptyRecord()), true);
const raw = { arch: 'arm', bits: 32 as const, bigEndian: false, base: 0x4000 };
const samples: [string, RawTarget?][] = [
  ['tiny'], ['debug-pie'], ['optimized'], ['elf32'], ['libexample.so'], ['arm.o'], ['pe64.exe'], ['mac.o'], ['win32.obj'], ['mips.o'], ['raw.bin', raw],
];

for (const [name, target] of samples) {
  withServer(`the server finds in ${name} what the browser finds`, async () => {
    const { session, context } = await open(name, target);
    const sent = await session.exportForAnalysis();
    expect(new TextDecoder('latin1').decode(await sent.arrayBuffer())).not.toMatch(/my.private/);
    expect(await analyze(session, 2)).toMatchObject({ complete: true, depth: 2 });
    // the list settles what an engine only finds out when it is asked, like the purity of a function.
    const functions = await session.executeCommand('aflj');
    const taken = await session.exportProject('raw');
    // the module holds one session at a time.
    session.close();

    const { session: here } = await open(name, target);
    await here.startAnalysisJob();
    // a saved project loses references into the stack of the emulation, also in native rizin.
    await here.importProject(await here.exportProject('raw'));
    expect(functions).toBe(await here.executeCommand('aflj'));
    const own = await here.exportProject('raw');
    expect(readSection(taken, '/core/analysis/functions')).toBe(readSection(own, '/core/analysis/functions'));
    expect(await work(taken)).toBe(await work(own));
    expect(Object.keys(readRecord(taken).runs)).toEqual(['aa', 'aaa']);

    const [latest] = await listRevisionMeta(context.id);
    expect(latest).toMatchObject({ reason: 'analysis', achievedDepth: 2, change: 'Analyzed on the online server' });
  });
}

withServer('a result finds the notes, the edited bytes and the place as they were, and is refused after a change', async () => {
  const { session, context } = await open('debug-pie');
  const main = (await session.executeCommand('s main;s')).trim();
  await session.editAnnotation({ kind: 'comment', address: main, value: 'mine' });
  session.setWriteMode(true);
  session.patchFile(0x10, 'ff');
  await analyze(session, 1);
  expect(session.snapshot().analyzed).toMatchObject({ depth: 1, wanted: 1 });
  expect((await getContext(context.id))?.analysisDepth).toBe(1);
  expect((await session.executeCommand('CC.;s')).trim().split(/\s+/)).toEqual(['mine', main]);
  expect((await downloaded(session))[0x10]).toBe(0xff);
  session.setWriteMode(true);
  session.replayEdit('undo');
  expect(session.readFileSlice(0x10, 1)[0]).not.toBe(0xff);

  const change = () => session.editAnnotation({ kind: 'comment', address: main, value: 'changed' });
  await expect(analyze(session, 2, change)).rejects.toThrow('changed since it was sent');
  await waits;
  expect((await session.executeCommand('CC. @ ' + main)).trim()).toBe('changed');
  expect(readdirSync(join(folder, 'store', 'jobs'))).toEqual([]);
});

withServer('a stop deletes the program on the server, and nothing is sent to one with another engine', async () => {
  const { session } = await open('debug-pie');
  const stop = new AbortController();
  const progress = ({ state }: OnlineProgress) => { if (state !== 'sending') stop.abort(); };
  await expect(analyzeOnline(page(session), { depth: 3 }, { signal: stop.signal, onProgress: progress })).rejects.toThrow('aborted');
  expect(readdirSync(join(folder, 'store', 'jobs'))).toEqual([]);

  const states: string[] = [];
  const other = { ...page(session), exportForAnalysis: async () => ({ data: await session.exportForAnalysis(), runtimeKey: 'another' }) };
  await expect(analyzeOnline(other, { depth: 1 }, { signal: new AbortController().signal, onProgress: ({ state }) => states.push(state) }))
    .rejects.toThrow('Nothing was sent.');
  expect(states).toEqual([]);
});

withServer('a connection that breaks in the middle of the result loses nothing', async () => {
  const { session } = await open('tiny');
  const { fetch } = globalThis;
  let broken = 0;
  const net = vi.spyOn(globalThis, 'fetch').mockImplementation(async (address, options) => {
    const answer = await fetch(address, options);
    if (!String(address).endsWith('/result') || broken++ > 1) return answer;
    return new Response(new ReadableStream({ start(body) { body.enqueue(new Uint8Array(9)); body.error(new TypeError('network error')); } }));
  });
  onTestFinished(() => net.mockRestore());
  expect(await analyze(session, 1)).toMatchObject({ complete: true, depth: 1, deleted: true });
  expect(broken).toBe(3);

  // not for ever, and with a reason. nobody says that something was deleted when it is not known.
  net.mockImplementation(async (address, options) => {
    if (options?.method === 'DELETE') throw new TypeError('network error');
    const answer = await fetch(address, options);
    return String(address).endsWith('/result') ? new Response(new ReadableStream({ start(body) { body.error(new TypeError('network error')); } })) : answer;
  });
  await expect(analyze(session, 1)).rejects.toThrow('The online server does not answer.');
  net.mockImplementation((address, options) => options?.method === 'DELETE' ? Promise.reject(new TypeError('network error')) : fetch(address, options));
  expect(await analyze(session, 1)).toMatchObject({ deleted: false });
});

it('a page without https says why it cannot share', async () => {
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const sealed = new Uint8Array(await (await sealShared(new Blob(['project']), secret)).arrayBuffer());
  expect(new TextDecoder().decode(await openShared(sealed, secret))).toBe('project');
  const plainPage = vi.spyOn(crypto, 'subtle', 'get').mockReturnValue({} as SubtleCrypto);
  onTestFinished(() => plainPage.mockRestore());
  await expect(sealShared(new Blob(['project']), secret)).rejects.toThrow('only a page with https can do');
  await expect(openShared(sealed, secret)).rejects.toThrow('only a page with https can do');
});

withServer('a link carries the names, comments and notes, and never the program', async () => {
  const { session, context } = await open('debug-pie');
  await session.startAnalysisJob();
  const main = (await session.executeCommand('s main;s')).trim();
  await session.editAnnotation({ kind: 'comment', address: main, value: 'for a friend' });
  await saveMarks(context.id, { notes: { text: 'look at main first', seen: '' } });
  const { signal } = new AbortController();
  const { link, made } = await shareProject(session as unknown as RizinInstance, context.name, 7, 'https://page.test/', signal);
  expect(link).toMatch(/^https:\/\/page\.test\/#share=[\w-]{22}\.[\w-]{43}$/);
  const { hash } = new URL(link);
  const [stored] = readdirSync(join(folder, 'store', 'links'));
  const bytes = readFileSync(join(folder, 'store', 'links', stored), 'latin1');
  for (const word of ['main', 'friend', hash.split('.')[1]]) expect(bytes).not.toContain(word);

  const shared = await fetchShared(readShareLink(hash)!);
  expect(shared).toMatchObject({
    name: context.name, hash: context.artifactHash, size: fixture('debug-pie').length, comments: 1, notes: 'look at main first', depth: 2,
  });
  expect(shared.functions).toBe(JSON.parse(await session.executeCommand('aflj')).length);
  expect(Math.round((shared.until.getTime() - Date.now()) / 86_400_000)).toBe(7);
  const code = Buffer.from(fixture('debug-pie').slice(0, 64));
  expect(Buffer.from(shared.data).includes(code)).toBe(false);
  await expect(readProject(shared.data)).rejects.toThrow('exported without its file');
  expect((await readProject(shared.data, async () => fixture('debug-pie')))!.name).toBe(context.name);

  const letter = hash.at(-5) === 'A' ? 'B' : 'A';
  await expect(fetchShared(readShareLink(hash.slice(0, -5) + letter + hash.slice(-4))!)).rejects.toThrow('Copy the whole link again');
  await expect(fetchShared(readShareLink(hash.slice(0, -1))!)).rejects.toThrow('not complete');
  expect(readShareLink('#help')).toBeNull();
  await expect(endLink({ id: made.id, remove: 'x' })).rejects.toThrow('Only the browser that made this link');
  await endLink(made);
  await expect(fetchShared(readShareLink(hash)!)).rejects.toThrow('has ended');
  await endLink(made);
});

withServer('an account keeps files until they are deleted', async () => {
  const key = newKey();
  expect(await serverFiles(key)).toMatchObject({ files: [], used: 0 });
  await sendFile(key, 'a b ü?.bin', new Blob([fixture('tiny')]));
  const { files, kept_until } = await serverFiles(key);
  expect(files).toMatchObject([{ name: 'a b ü?.bin', size: fixture('tiny').length }]);
  expect(Math.round((Date.parse(kept_until!) - Date.now()) / 86_400_000)).toBe(keptDays);
  await deleteFile(key, 'a b ü?.bin');
  expect((await serverFiles(key)).files).toEqual([]);
  await deleteAccount(key);
  await expect(sendFile(key, 'large', { size: 2 ** 30 } as Blob)).rejects.toThrow('This file has 1,024 MiB. The online server takes up to 100 MiB.');
});

it('a server that is gone says so in one line', async () => {
  vi.stubEnv('VITE_ONLINE_SERVER_URL', 'http://127.0.0.1:9');
  await expect(serverState()).rejects.toThrow('The online server does not answer. Everything else works without it.');
  vi.stubEnv('VITE_ONLINE_SERVER_URL', '');
  expect(onlineServer()).toBeUndefined();
});
