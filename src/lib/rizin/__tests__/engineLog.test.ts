import { expect, it, onTestFinished } from 'vitest';
import { CommandTrace, EngineLog, mainCommand } from '../engineLog';
import { RizinInstance } from '../RizinInstance';
import { fixture, startSession, withEngine } from './engine';

const run = (command: string, ms = 1, size = 10, failed = false) => ({ command, ms, size, failed });

it('hands over what ran since the last message, and counts what a long one left out', () => {
  const trace = new CommandTrace(3);
  expect(trace.take()).toBeUndefined();
  trace.add(run('s'));
  trace.add(run('pdfj @ 0x10', 4, 900));
  expect(trace.take()).toEqual({ commands: [run('s'), run('pdfj @ 0x10', 4, 900)], more: 0 });
  expect(trace.take()).toBeUndefined();
  // the slow ones say where the time went.
  for (const ms of [1, 5, 2, 9, 1]) trace.add(run('afvl', ms));
  expect(trace.take()).toEqual({ commands: [run('afvl', 5), run('afvl', 2), run('afvl', 9)], more: 2 });
});

it('keeps only the start of a very long command', () => {
  const trace = new CommandTrace();
  trace.add(run('wx ' + '90'.repeat(5000)));
  expect(trace.take()!.commands[0].command).toBe('wx ' + '90'.repeat(5000).slice(0, 397) + '\u2026');
});

it('names a request after the command that answered it', () => {
  expect(mainCommand([run('e asm.bits'), run('pdfj @ 0x10', 3, 16700), run('afvlj @ 0x10', 9, 300)])?.command).toBe('pdfj @ 0x10');
  expect(mainCommand([])).toBeUndefined();
  // nothing was printed, so the time decides.
  expect(mainCommand([run('s 0x10', 0.1, 0), run('aaa', 800, 0)])?.command).toBe('aaa');
});

it('keeps the last requests and tells who listens', () => {
  const log = new EngineLog(2);
  let told = 0;
  const stop = log.listen(() => { told++; });
  log.add('getFunctionDetails', { commands: [run('pdfj @ 0x10', 3, 100), run('afvlj', 2, 5)], more: 0 });
  log.add('getXrefs', { commands: [run('axtj @ 0x10', 1, 2, true)], more: 4 });
  log.add('getXrefs', { commands: [run('axtj @ 0x20')], more: 0 });
  expect(log.requests.map(({ id, method, ms, size, failed, more }) => ({ id, method, ms, size, failed, more }))).toEqual([
    { id: 2, method: 'getXrefs', ms: 1, size: 2, failed: true, more: 4 },
    { id: 3, method: 'getXrefs', ms: 1, size: 10, failed: false, more: 0 },
  ]);
  expect(log.last(['getXrefs'])?.id).toBe(3);
  expect(log.last(['getDecompilation'])).toBeUndefined();
  expect(told).toBe(3);
  stop();
  log.clear();
  expect(log.requests).toEqual([]);
  expect(told).toBe(3);
});

it('files each command under the request that caused it', async () => {
  const worker = Object.assign(new EventTarget(), { postMessage: () => {}, terminate: () => {} });
  const say = (data: object) => worker.dispatchEvent(new MessageEvent('message', { data }));
  const instance = new RizinInstance(worker as unknown as Worker);
  const read = instance.getXrefs('0x10');
  const typed = instance.executeCommand('zz');
  say({ event: 'job', job: null, trace: { commands: [run('aa', 900)], more: 0 } });
  say({ id: 1, ok: true, state: {}, result: { xrefs: [] }, trace: { commands: [run('axtj @ 0x10')], more: 0 } });
  // nothing had to be asked.
  say({ id: 9, ok: true, state: {}, result: {} });
  say({ id: 2, ok: false, error: 'no such command', trace: { commands: [run('zz', 1, 0, true)], more: 0 } });
  await read;
  await expect(typed).rejects.toThrow('no such command');
  expect(instance.log.requests.map(({ method, failed, commands }) => [method, failed, commands[0].command]))
    .toEqual([[null, false, 'aa'], ['getXrefs', false, 'axtj @ 0x10'], ['executeCommand', true, 'zz']]);
  instance.abandon();
  expect(instance.log.requests).toEqual([]);
});

withEngine('measures every command of a session, also one that fails or is stopped', async () => {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'tiny', data: fixture('tiny') }, { enableCache: false, deferAnalysis: true });
  expect(session.trace.take()!.commands.length).toBeGreaterThan(5);
  const typed = async (command: string) => {
    await session.executeCommandDetailed(command).catch(() => undefined);
    return session.trace.take()!.commands.find(row => row.command === command);
  };
  expect(await typed('p8 4 @ 0x401115')).toMatchObject({ size: 9, failed: false });
  expect(await typed('nonsense')).toMatchObject({ failed: true });
  let asked = 0;
  session.stop = { requested: () => ++asked > 3, clear: () => {} };
  const stopped = await typed('aac');
  expect(stopped).toMatchObject({ failed: true });
  expect(stopped!.ms).toBeGreaterThan(0);
});

withEngine('clear says where the output after it begins, bytes of the file do not', async () => {
  const session = await startSession(undefined, true);
  await session.open({ name: 'clearing', data: new TextEncoder().encode('\x1b[2Jafter clear') }, { enableCache: false, analysisDepth: 0 });
  const after = async (command: string) => {
    const { output, clearedAt } = await session.executeCommandDetailed(command);
    return clearedAt === undefined ? undefined : output.slice(clearedAt).trim();
  };
  expect(await after('clear')).toBe('');
  expect(await after('echo before; cls; echo behind')).toBe('behind');
  expect(await after('psz @ 0')).toBeUndefined();
});
