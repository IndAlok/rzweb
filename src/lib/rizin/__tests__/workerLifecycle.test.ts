import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi, onTestFinished } from 'vitest';
import { RizinInstance } from '../RizinInstance';
import { createRizinWorker } from '../RizinLoader';
import { createContext, getContext } from '../contextStore';
import { describeChanges, hasUnsavedWork } from '../closing';
import { keepMarks } from '../saveMarks';
import { fillDisk } from './fullDisk';

const workers = vi.hoisted(() => [] as Worker[]);
vi.mock('../rizin.worker.ts?worker', () => ({
  default: class extends EventTarget {
    postMessage = vi.fn();
    terminate = vi.fn();
    constructor() {
      super();
      workers.push(this as unknown as Worker);
    }
  },
}));

afterEach(() => {
  workers.length = 0;
  vi.useRealTimers();
});

function reply(worker: Worker, data: object) {
  worker.dispatchEvent(new MessageEvent('message', { data }));
}

async function ready() {
  const loading = createRizinWorker();
  const worker = workers[workers.length - 1];
  reply(worker, { event: 'ready' });
  const instance = new RizinInstance(await loading);
  return { worker, instance };
}

it('knows how far the running request has read the file', async () => {
  const { worker, instance } = await ready();
  const told: unknown[] = [];
  instance.onStateChanged(() => told.push(instance.reading));
  const strings = instance.reloadReport('strings');
  const flags = instance.settings();
  expect(instance.reading).toBeNull();
  reply(worker, { event: 'reading', done: 5, total: 9 });
  expect(told).toEqual([{ done: 5, total: 9 }]);
  const { calls } = (worker.postMessage as ReturnType<typeof vi.fn>).mock;
  const id = (method: string) => calls.map(([message]) => message).find(message => message.method === method).id;
  reply(worker, { id: id('reloadReport'), ok: false, error: 'no strings' });
  await expect(strings).rejects.toThrow('no strings');
  expect(instance.reading).toBeNull();
  reply(worker, { id: id('settings'), ok: false, error: 'no settings' });
  await expect(flags).rejects.toThrow();
  reply(worker, { event: 'reading', done: 7, total: 9 });
  expect(instance.reading).toBeNull();
});

it('has a revision of its own after each change, whether or not a page listens', async () => {
  const one = await ready();
  const two = await ready();
  const seen = [one.instance.revision, two.instance.revision];
  reply(one.worker, { event: 'analysisChanged', analysis: null, state: {} });
  seen.push(one.instance.revision);
  const told = vi.fn(() => seen.push(two.instance.revision));
  two.instance.onAnalysisChanged(told);
  two.instance.renew();
  expect(told).toHaveBeenCalledTimes(1);
  expect(new Set(seen).size).toBe(4);
});

it('leaves startup at once on navigation, and ends it with its timers when nobody asks again', async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const loading = createRizinWorker({ signal: controller.signal });
  controller.abort();
  await expect(loading).rejects.toMatchObject({ name: 'AbortError' });
  vi.advanceTimersByTime(3000);
  reply(workers[0], { event: 'ready' });
  expect(workers[0].terminate).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
  await expect(createRizinWorker({ signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
  expect(workers).toHaveLength(1);
});

it('cleans up undecodable startup messages and initialization timeouts', async () => {
  vi.useFakeTimers();
  const first = createRizinWorker();
  workers[0].dispatchEvent(new Event('messageerror'));
  await expect(first).rejects.toThrow('its answer cannot be read');
  const second = createRizinWorker();
  vi.advanceTimersByTime(90000);
  await expect(second).rejects.toThrow('did not start in time');
  for (const worker of workers) expect(worker.terminate).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('starts an engine again when the memory of a closed one is not free yet', async () => {
  vi.useFakeTimers();
  const failed = (message: string) => reply(workers[workers.length - 1], { event: 'progress', phase: 'error', message });
  const full = 'Rizin could not be loaded. There is too little memory for it. Close other files and tabs, then try again.';
  const started = createRizinWorker();
  failed(full);
  await vi.advanceTimersByTimeAsync(1000);
  failed(full);
  await vi.advanceTimersByTimeAsync(4000);
  expect(workers).toHaveLength(3);
  reply(workers[2], { event: 'ready' });
  expect(await started).toBe(workers[2]);
  expect(workers.map(worker => vi.mocked(worker.terminate).mock.calls.length)).toEqual([1, 1, 0]);

  const never = createRizinWorker().catch(String);
  for (const time of [1000, 4000, 0]) {
    failed(full);
    await vi.advanceTimersByTimeAsync(time);
  }
  expect(await never).toContain('too little memory');
  expect(workers).toHaveLength(6);

  const other = createRizinWorker().catch(String);
  failed('Rizin could not be loaded. The file is damaged.');
  expect(await other).toContain('damaged');
  expect(workers).toHaveLength(7);

  const controller = new AbortController();
  const left = createRizinWorker({ signal: controller.signal }).catch(String);
  failed(full);
  await vi.advanceTimersByTimeAsync(10);
  controller.abort(new Error('left'));
  expect(await left).toContain('left');
  await vi.advanceTimersByTimeAsync(9000);
  expect(workers).toHaveLength(9);
  expect(vi.mocked(workers[8].terminate)).toHaveBeenCalledTimes(1);
});

it('waits for a slow engine that keeps reporting', async () => {
  vi.useFakeTimers();
  const progress = { event: 'progress', phase: 'downloading', loaded: { received: 1048576 } };
  const slow = createRizinWorker();
  for (let minute = 0; minute < 4; minute++) {
    vi.advanceTimersByTime(60000);
    reply(workers[0], progress);
  }
  vi.advanceTimersByTime(60000);
  reply(workers[0], { event: 'ready' });
  expect(await slow).toBe(workers[0]);
  const stalled = createRizinWorker();
  reply(workers[1], progress);
  vi.advanceTimersByTime(90000);
  await expect(stalled).rejects.toThrow('did not start in time');
  expect(vi.getTimerCount()).toBe(0);
});

it('starts a later engine from what the first one loaded', async () => {
  vi.resetModules();
  const { createRizinWorker: create } = await import('../RizinLoader');
  const failed = create();
  reply(workers[0], { event: 'progress', phase: 'error', message: 'HTTP 503' });
  await expect(failed).rejects.toThrow('HTTP 503');
  const first = create();
  const runtime = { script: new Blob(['']), module: {}, manifest: {} };
  reply(workers[1], { event: 'runtime', runtime });
  reply(workers[1], { event: 'ready' });
  await first;
  const second = create();
  reply(workers[2], { event: 'ready' });
  await second;
  const sent = workers.map(worker => vi.mocked(worker.postMessage).mock.calls[0][0]);
  expect(sent.map(({ runtime }) => runtime)).toEqual([undefined, undefined, runtime]);
});

it('loads the engine once for a dialog and for the page of its file', async () => {
  vi.resetModules();
  const { createRizinWorker: create } = await import('../RizinLoader');
  const dialog = new AbortController();
  const preview = create({ signal: dialog.signal, name: 'preview' });
  const half = { event: 'progress', phase: 'downloading', loaded: { received: 5, total: 10 } };
  reply(workers[0], half);
  dialog.abort();
  await expect(preview).rejects.toMatchObject({ name: 'AbortError' });
  const told = vi.fn();
  const page = create({ onProgress: told });
  expect(told.mock.calls).toEqual([['downloading', half.loaded]]);
  expect(workers).toHaveLength(1);
  const runtime = { script: new Blob(['']), module: {}, manifest: {} };
  reply(workers[0], { event: 'runtime', runtime });
  await vi.waitFor(() => expect(workers).toHaveLength(2));
  expect(vi.mocked(workers[1].postMessage).mock.calls[0][0].runtime).toBe(runtime);
  reply(workers[0], { event: 'ready' });
  await vi.waitFor(() => expect(workers[0].terminate).toHaveBeenCalledTimes(1));
  reply(workers[1], { event: 'ready' });
  expect(await page).toBe(workers[1]);
});

it('gives an engine that cannot be shared to the page when its dialog has closed', async () => {
  const dialog = new AbortController();
  const preview = createRizinWorker({ signal: dialog.signal, name: 'preview' });
  dialog.abort();
  await expect(preview).rejects.toMatchObject({ name: 'AbortError' });
  const pages = [createRizinWorker(), createRizinWorker()];
  reply(workers[0], { event: 'ready' });
  expect(await pages[0]).toBe(workers[0]);
  expect(workers[0].terminate).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(workers).toHaveLength(2));
  reply(workers[1], { event: 'ready' });
  expect(await pages[1]).toBe(workers[1]);
});

it('loads the engine ahead for whoever asks first, and tells everyone who waits when that fails', async () => {
  vi.useFakeTimers();
  vi.resetModules();
  const { createRizinWorker: create, prepareEngine } = await import('../RizinLoader');
  prepareEngine();
  prepareEngine();
  const both = [create({ name: 'preview' }), create()];
  expect(workers).toHaveLength(1);
  reply(workers[0], { event: 'progress', phase: 'error', message: 'HTTP 503' });
  for (const one of both) await expect(one).rejects.toThrow('HTTP 503');

  prepareEngine();
  reply(workers[1], { event: 'runtime', runtime: { script: new Blob(['']), module: {}, manifest: {} } });
  reply(workers[1], { event: 'ready' });
  await vi.waitFor(() => expect(workers[1].terminate).toHaveBeenCalledTimes(1));
  prepareEngine();
  const page = create();
  expect(workers).toHaveLength(3);
  reply(workers[2], { event: 'ready' });
  expect(await page).toBe(workers[2]);
  expect(vi.getTimerCount()).toBe(0);
});

it('compiles the engine of the offline copy before a file is chosen, and fetches nothing for it', async () => {
  vi.resetModules();
  vi.stubEnv('VITE_RIZIN_MANIFEST_SHA256', 'a'.repeat(64));
  const match = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('caches', { match });
  onTestFinished(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  const { createRizinWorker: create, warmEngine } = await import('../RizinLoader');
  const device = (own: object) => vi.stubGlobal('navigator', { deviceMemory: 8, ...own });
  device({});
  await warmEngine();
  expect(workers).toHaveLength(0);

  match.mockResolvedValue(new Response());
  for (const small of [{ deviceMemory: 2 }, { connection: { saveData: true } }]) {
    device(small);
    await warmEngine();
  }
  expect(workers).toHaveLength(0);

  device({});
  const sent = (worker: Worker) => vi.mocked(worker.postMessage).mock.calls[0][0];
  const failing = warmEngine();
  await vi.waitFor(() => expect(workers).toHaveLength(1));
  expect(sent(workers[0])).toMatchObject({ control: 'init', stored: true });
  const waiting = create();
  reply(workers[0], { event: 'progress', phase: 'error', message: 'damaged' });
  await failing;
  await vi.waitFor(() => expect(workers).toHaveLength(2));
  expect(sent(workers[1]).stored).toBeUndefined();
  reply(workers[1], { event: 'progress', phase: 'error', message: 'HTTP 503' });
  await expect(waiting).rejects.toThrow('HTTP 503');

  const warm = warmEngine();
  await vi.waitFor(() => expect(workers).toHaveLength(3));
  const runtime = { script: new Blob(['']), module: {}, manifest: {} };
  reply(workers[2], { event: 'runtime', runtime });
  await warm;
  expect(workers[2].terminate).toHaveBeenCalledTimes(1);
  await warmEngine();
  const page = create();
  expect(workers).toHaveLength(4);
  expect(sent(workers[3])).toMatchObject({ control: 'init', runtime });
  reply(workers[3], { event: 'ready' });
  expect(await page).toBe(workers[3]);
});

it('rejects all outstanding requests when a worker fails', async () => {
  const { worker, instance } = await ready();
  const requests = [instance.readFileSlice(0, 4), instance.executeCommand('s')];
  reply(worker, { event: 'progress', phase: 'error', message: 'load failed' });
  for (const request of requests) await expect(request).rejects.toThrow('load failed');
  await instance.close();
  expect(worker.terminate).toHaveBeenCalledTimes(1);
});

it('settles pending work even when shutdown is blocked', async () => {
  vi.useFakeTimers();
  const { worker, instance } = await ready();
  const pending = instance.readFileSlice(0, 4);
  const close = instance.close();
  expect(instance.close()).toBe(close);
  await expect(instance.executeCommand('s')).rejects.toThrow('The engine was closed');
  vi.advanceTimersByTime(15000);
  await expect(close).rejects.toThrow('did not close in time');
  await expect(pending).rejects.toThrow('did not close in time');
  expect(worker.terminate).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('isolates responses and releases listeners through 50 tab lifetimes', async () => {
  vi.useFakeTimers();
  const parked = await ready();
  for (let i = 0; i < 50; i++) {
    const { instance, worker } = await ready();
    const read = instance.executeCommand('s');
    const inactive = parked.instance.executeCommand('s');
    reply(parked.worker, { id: i + 1, ok: true, state: {}, result: { output: 'parked' } });
    reply(worker, { id: 1, ok: true, state: {}, result: { output: 'current' } });
    expect(await read).toBe('current');
    expect(await inactive).toBe('parked');
    const close = instance.close();
    reply(worker, { id: 2, ok: true, state: {}, result: {} });
    await close;
    worker.dispatchEvent(new Event('error'));
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  }
  const closing = parked.instance.close();
  reply(parked.worker, { id: 51, ok: true, state: {}, result: {} });
  await closing;
  expect(parked.worker.terminate).toHaveBeenCalledTimes(1);
});

it('stops only the request that runs', async () => {
  vi.stubGlobal('crossOriginIsolated', true);
  const { worker, instance } = await ready();
  vi.unstubAllGlobals();
  const sent = vi.mocked(worker.postMessage).mock.calls.map(([message]) => message);
  const flag = sent.find(message => message.control === 'stopFlag').flag as Int32Array;
  expect(instance.stop()).toBe(false);
  const [first, second] = [instance.readFileSlice(0, 4), instance.executeCommand('aaa')];
  expect(instance.stop()).toBe(true);
  const [one, two] = vi.mocked(worker.postMessage).mock.calls.flatMap(([message]) => message.method ? [message.id] : []);
  expect(Atomics.load(flag, one)).toBe(one);
  reply(worker, { id: one, ok: false, error: 'stopped' });
  await expect(first).rejects.toThrow('stopped');
  instance.stop();
  expect(Atomics.load(flag, two)).toBe(two);
  expect(worker.postMessage).toHaveBeenLastCalledWith({ control: 'stop', id: two });
  instance.abandon();
  await expect(second).rejects.toThrow('The engine was closed.');
});

it('stops the engine for a cancelled search only while that search runs', async () => {
  vi.stubGlobal('crossOriginIsolated', true);
  const { worker, instance } = await ready();
  vi.unstubAllGlobals();
  const flag = vi.mocked(worker.postMessage).mock.calls.map(([message]) => message).find(message => message.control === 'stopFlag').flag as Int32Array;
  const first = instance.readFileSlice(0, 4);
  const controller = new AbortController();
  const search = instance.searchRecords({ domain: 'strings', query: 'a' }, controller.signal);
  const [one, two] = vi.mocked(worker.postMessage).mock.calls.flatMap(([message]) => message.method ? [message.id] : []);
  controller.abort();
  expect(Atomics.load(flag, one)).toBe(0);
  expect(worker.postMessage).toHaveBeenLastCalledWith({ control: 'cancelSearch', id: two });
  reply(worker, { id: one, ok: true, state: {}, result: { bytes: new Uint8Array(4) } });
  await first;
  instance.abandon();
  await expect(search).rejects.toThrow('The engine was closed.');
});

async function isolated() {
  vi.stubGlobal('crossOriginIsolated', true);
  const { worker, instance } = await ready();
  vi.unstubAllGlobals();
  const messages = () => vi.mocked(worker.postMessage).mock.calls.map(([message]) => message);
  const flag = messages().find(message => message.control === 'stopFlag').flag as Int32Array;
  return { worker, instance, messages, flag, begin: (id: number) => Atomics.store(flag, id, -id) };
}

it('takes back a command that waits and leaves the running one alone', async () => {
  const { worker, instance, flag, begin } = await isolated();
  const analysis = instance.startAnalysis();
  begin(1);
  const [first, second] = [instance.executeCommandDetailed('wx 90'), instance.executeCommandDetailed('wx cc')];
  expect(instance.stop(first.id)).toBe(true);
  await expect(first).rejects.toMatchObject({ name: 'AbortError', message: 'Stopped before it started.' });
  expect(instance.stop(second.id)).toBe(true);
  await expect(second).rejects.toThrow('before it started');
  expect(instance.waiting).toEqual(['startAnalysis']);
  expect([1, first.id, second.id].map(id => Atomics.load(flag, id))).toEqual([-1, first.id, second.id]);
  expect(instance.stop(first.id)).toBe(false);
  reply(worker, { id: 1, ok: true, state: {}, result: { job: null } });
  await analysis;
  expect(instance.waiting).toEqual([]);
});

it('does not claim that a command never ran when the engine has begun it', async () => {
  const { worker, instance, messages, begin } = await isolated();
  const read = instance.readFileSlice(0, 4);
  const typed = instance.executeCommandDetailed('aaa');
  begin(typed.id);
  expect(instance.stop(typed.id)).toBe(true);
  expect(messages().pop()).toEqual({ control: 'stop', id: typed.id });
  reply(worker, { id: 1, ok: true, state: {}, result: { bytes: new Uint8Array(4) } });
  await read;
  reply(worker, { id: typed.id, ok: true, state: {}, result: { output: 'part', interrupted: true } });
  expect(await typed).toMatchObject({ interrupted: true });
});

it('leaves only a restart when a stopped command goes on, and says so', async () => {
  vi.useFakeTimers();
  const { instance, begin } = await isolated();
  const typed = instance.executeCommandDetailed('/x 41');
  begin(typed.id);
  const changed = vi.fn();
  instance.onStateChanged(changed);
  expect(instance.stopStep()).toBe('ask');
  instance.stop();
  expect(instance.stopStep(typed.id)).toBe('wait');
  expect(changed).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(3000);
  expect(instance.stopStep(typed.id)).toBe('restart');
  expect(changed).toHaveBeenCalledTimes(2);
  instance.abandon();
  await expect(typed).rejects.toThrow('The engine was closed.');
});

it.each([
  ['a command that ended and reads its lists again', (instance: RizinInstance) => instance.executeCommand('aaa'), 30_000],
  ['a script, which can go on after it', (instance: RizinInstance) => instance.runScript('while (true) {}', 'js'), 3000],
])('gives %s its time after the engine took the stop, and says when that is over', async (_, start, patience) => {
  vi.useFakeTimers();
  const { instance, begin } = await isolated();
  const request = start(instance);
  begin(1);
  instance.stop();
  begin(1);
  let shown = instance.stopStep();
  instance.onStateChanged(() => { shown = instance.stopStep(); });
  vi.advanceTimersByTime(patience - 1);
  expect([shown, instance.stopStep()]).toEqual(['wait', 'wait']);
  vi.advanceTimersByTime(1);
  expect(shown).toBe('restart');
  instance.abandon();
  await expect(request).rejects.toThrow('The engine was closed.');
});

it.each([
  ['a command', (instance: RizinInstance) => instance.executeCommand('aaa')],
  ['an analysis', (instance: RizinInstance) => instance.startAnalysis()],
  ['a script', (instance: RizinInstance) => instance.runScript('rz.cmd("aaa")', 'js')],
])('gives %s its time when the stop comes after the end of its work', async (_, start) => {
  vi.useFakeTimers();
  const { worker, instance, begin } = await isolated();
  const request = start(instance);
  begin(1);
  reply(worker, { event: 'ended' });
  expect(instance.stopStep()).toBe('ask');
  instance.stop();
  vi.advanceTimersByTime(29_999);
  expect(instance.stopStep()).toBe('wait');
  vi.advanceTimersByTime(1);
  expect(instance.stopStep()).toBe('restart');
  instance.abandon();
  await expect(request).rejects.toThrow('The engine was closed.');
});

it('offers the restart in time where the clock of the page is rounded', async () => {
  vi.useFakeTimers();
  const { instance, begin } = await isolated();
  const typed = instance.executeCommandDetailed('/x 41');
  begin(typed.id);
  const clock = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 50);
  instance.stop();
  clock.mockRestore();
  let step = instance.stopStep();
  instance.onStateChanged(() => { step = instance.stopStep(); });
  vi.advanceTimersByTime(3000);
  expect(step).toBe('restart');
  instance.abandon();
  await expect(typed).rejects.toThrow('The engine was closed.');
});

it('never asks a half finished edit or save to stop', async () => {
  const { instance } = await isolated();
  const edits = [instance.editAnnotation({ kind: 'comment', address: '0x1000', value: 'kept' }), instance.checkpoint()];
  expect(instance.stopStep()).toBe('restart');
  expect(instance.stop()).toBe(false);
  instance.abandon();
  for (const edit of edits) await expect(edit).rejects.toThrow('The engine was closed.');
});

it('shows a cancel request before the worker answers', async () => {
  const { worker, instance } = await ready();
  const job = { id: 'one', contextId: 'project', phase: 'aaa', progress: 60, message: 'Running aaa.', status: 'analyzing' };
  const analysis = instance.startAnalysis();
  reply(worker, { event: 'job', job });
  const seen: boolean[] = [];
  instance.onStateChanged(() => seen.push(instance.cancelling));
  const cancel = instance.cancelAnalysis();
  expect(seen).toEqual([true]);
  reply(worker, { event: 'job', job: { ...job, message: 'Running aaa. So far 3 functions.' } });
  expect(instance.cancelling).toBe(true);
  reply(worker, { event: 'job', job: { ...job, status: 'idle', phase: 'cancelled' } });
  expect(instance.cancelling).toBe(false);
  reply(worker, { event: 'job', job: { ...job, id: 'two' } });
  expect(instance.cancelling).toBe(false);
  instance.abandon();
  for (const request of [analysis, cancel]) await expect(request).rejects.toThrow('The engine was closed.');
});

it.each([false, true])('cannot stop a command without shared memory, isolated page: %s', async isolated => {
  vi.stubGlobal('crossOriginIsolated', isolated);
  vi.stubGlobal('SharedArrayBuffer', undefined);
  onTestFinished(() => { vi.unstubAllGlobals(); });
  const { instance } = await ready();
  const request = instance.executeCommand('aaa');
  expect(instance.stop()).toBe(false);
  expect(instance.stopStep()).toBe('restart');
  instance.abandon();
  await expect(request).rejects.toThrow('The engine was closed.');
});

it.each([
  ['pdg @ 0x1000', ['pdg', 'auto']],
  ['pdz @ 0x1000', ['pdz']],
] as const)('a function that ended the engine with %s in the terminal waits for a person', async (command, waiting) => {
  const { worker, instance } = await ready();
  const file = { name: 'deep', tab: {} };
  vi.spyOn(instance, 'currentFile', 'get').mockReturnValue(file);
  const typed = instance.executeCommand(command);
  reply(worker, { event: 'progress', phase: 'error', message: 'Maximum call stack size exceeded', command });
  await expect(typed).rejects.toThrow();
  expect((['pdg', 'pdd', 'pdz', 'auto'] as const).filter(engine => instance.haltedAt('0x1000', engine)).sort()).toEqual([...waiting].sort());
  expect(instance.lost).toBe(false);
});

it('says where the page is before the engine has followed, and tells the page only where a command went', async () => {
  const { worker, instance } = await ready();
  const [went, shown] = [[] as string[], [] as string[]];
  instance.onSeek(address => went.push(address));
  instance.onStateChanged(() => { shown.push(instance.getCurrentAddress()); });
  const answer = (id: number, currentAddress: string) => reply(worker, { id, ok: true, state: { currentAddress }, result: { output: '' } });
  const typed = instance.executeCommand('aaa; s main');
  const clicks = [instance.seek(0x2000), instance.seek('0x3000')];
  expect(shown).toEqual(['0x2000', '0x3000']);
  answer(1, '0x1000');
  answer(2, '0x2000');
  expect(instance.getCurrentAddress()).toBe('0x3000');
  answer(3, '0x3000');
  await Promise.all([typed, ...clicks]);
  expect(went).toEqual([]);
  await instance.seek('12288');
  const next = instance.executeCommand('s 0x4000');
  answer(4, '0x4000');
  await next;
  expect(went).toEqual(['0x4000']);
  expect(instance.getCurrentAddress()).toBe('0x4000');
  const lost = instance.seek(0x5000);
  reply(worker, { id: 5, ok: false, error: 'no engine' });
  await expect(lost).rejects.toThrow('no engine');
  expect(instance.getCurrentAddress()).toBe('0x4000');
  expect(shown.at(-1)).toBe('0x4000');
});

it('keeps its place when it closes', async () => {
  const { worker, instance } = await ready();
  const went: string[] = [];
  instance.onSeek(address => went.push(address));
  const typed = instance.executeCommand('s 0x4000');
  const closed = instance.close();
  reply(worker, { id: 1, ok: true, state: { currentAddress: '0x4000' }, result: { output: '' } });
  reply(worker, { id: 2, ok: true, state: { currentAddress: '0x00000000' }, result: {} });
  await Promise.all([typed, closed]);
  expect(went).toEqual(['0x4000']);
});

it('counts a bookmark without room as unsaved, gives it to the engine and saves it with the project', async () => {
  const { id } = await createContext({ name: 'marked', data: Uint8Array.of(1) });
  const { worker, instance } = await ready();
  const posted = () => vi.mocked(worker.postMessage).mock.calls.map(([message]) => message);
  void instance.open({ name: 'marked', data: Uint8Array.of(1) }, { contextId: id });
  const told = vi.fn();
  instance.onStateChanged(told);
  const bookmarks = [{ address: 16, name: 'start' }];

  const disk = fillDisk();
  await keepMarks(id, { bookmarks });
  expect(told).toHaveBeenCalled();
  expect(instance.saveIssue).toEqual({ kind: 'quota', message: 'The browser has no space for the last change to your bookmarks.' });
  expect(hasUnsavedWork(instance)).toBe(true);
  expect(describeChanges(instance)).toContain('Analysis and notes: changed since the last snapshot\nProject: not saved yet');
  expect(posted().at(-1)).toEqual({ control: 'marks', id, kept: { changes: { bookmarks }, issue: instance.saveIssue } });

  const state = { ...instance, currentAddress: '0x0', changedBytes: false, changedAnalysis: false, pendingDownload: false, notices: [], edits: instance.edits };
  const answer = async (saving: Promise<boolean>) => {
    reply(worker, { id: posted().filter(({ method }) => method).at(-1).id, ok: true, result: { ok: true }, state });
    return saving;
  };
  expect(await answer(instance.checkpoint())).toBe(false);
  expect(instance.saveIssue?.kind).toBe('quota');
  disk.full = false;
  expect(await answer(instance.checkpoint())).toBe(true);
  expect(instance.saveIssue).toBeNull();
  expect(posted().at(-1)).toEqual({ control: 'marks', id, kept: undefined });
  expect((await getContext(id))?.bookmarks).toEqual(bookmarks);
});
