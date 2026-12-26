import { afterEach, expect, it, vi } from 'vitest';
import { describeChanges, hasUnsavedWork, saveBeforeClose, saveTogether } from '../closing';
import { RizinInstance } from '../RizinInstance';
import type { AnalysisJob } from '../../context/types';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const idle = { pendingSave: false, saveIssue: null, job: null, waiting: [] };
const job = { status: 'analyzing' } as AnalysisJob;

it('only waits for a tab that can lose something', () => {
  expect(hasUnsavedWork(idle)).toBe(false);
  expect(hasUnsavedWork({ ...idle, job: { ...job, status: 'idle' } })).toBe(false);
  expect(hasUnsavedWork({ ...idle, waiting: ['getFunctionDetails', 'readFileSlice'] })).toBe(false);
  expect(hasUnsavedWork({ ...idle, pendingSave: true })).toBe(true);
  expect(hasUnsavedWork({ ...idle, saveIssue: { kind: 'quota', message: 'full' } })).toBe(true);
  expect(hasUnsavedWork({ ...idle, job })).toBe(true);
  expect(hasUnsavedWork({ ...idle, waiting: ['getXrefs', 'executeCommand'] })).toBe(true);
});

it('names what is changed, saved and downloaded one by one', () => {
  const none = { bytes: false, analysis: false, download: false };
  const text = (changes: Partial<typeof none>, pendingSave = false, temporary = false) =>
    describeChanges({ changes: { ...none, ...changes }, pendingSave, temporary }).split('\n');
  expect(text({})).toEqual(['Bytes: as in the original file', 'Analysis and notes: as in the last snapshot', 'Project: saved']);
  expect(text({ bytes: true, analysis: true, download: true }, true)).toEqual([
    'Bytes: edited, not downloaded yet', 'Analysis and notes: changed since the last snapshot', 'Project: not saved yet',
  ]);
  expect(text({ bytes: true })[0]).toBe('Bytes: edited and downloaded');
  expect(text({ bytes: true, download: true })[0]).toBe('Bytes: edited, not downloaded yet');
  expect(text({}, false, true)).toEqual(['Bytes: as in the original file', 'Analysis and notes: only in memory']);
});

it('stops the analysis before it saves and reports a save that did not happen', async () => {
  const order: string[] = [];
  const session = {
    ...idle, job,
    cancelAnalysis: vi.fn(async () => { order.push('cancel'); return null; }),
    flush: vi.fn(async () => { order.push('flush'); return true; }),
  };
  expect(await saveBeforeClose(session)).toBe(true);
  expect(order).toEqual(['cancel', 'flush']);
  expect(await saveBeforeClose({ ...session, flush: async () => false })).toBe(false);
  expect(await saveBeforeClose({ ...session, saveIssue: { kind: 'conflict', message: 'newer revision' } })).toBe(false);
});

function savingTab() {
  let finish = (_saved: boolean): void => undefined;
  let fail = (_error: Error): void => undefined;
  const saved = new Promise<boolean>((resolve, reject) => { finish = resolve; fail = reject; });
  return { ...idle, cancelAnalysis: async () => null, flush: () => saved, finish, fail };
}

it('asks nothing when every tab is saved in time', async () => {
  vi.useFakeTimers();
  const tabs = [savingTab(), savingTab()];
  const ask = vi.fn();
  const left = saveTogether(tabs, 5000, ask);
  await vi.advanceTimersByTimeAsync(4000);
  tabs.forEach(tab => tab.finish(true));
  expect(await left).toEqual([]);
  await vi.advanceTimersByTimeAsync(5000);
  expect(ask).not.toHaveBeenCalled();
  expect(await saveTogether([], 5000, ask)).toEqual([]);
});

it('asks once for the tabs that are late and goes on when they are saved after all', async () => {
  vi.useFakeTimers();
  const [quick, slow] = [savingTab(), savingTab()];
  const ask = vi.fn();
  const left = saveTogether([quick, slow], 5000, ask);
  quick.finish(true);
  await vi.advanceTimersByTimeAsync(5000);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(ask.mock.calls[0][0]).toEqual([slow]);
  slow.finish(true);
  expect(await left).toEqual([]);
});

it('gives up only what is not saved when the user leaves', async () => {
  vi.useFakeTimers();
  const [quick, slow] = [savingTab(), savingTab()];
  quick.finish(true);
  const left = saveTogether([quick, slow], 5000, (_late, _failed, answer) => answer(true));
  await vi.advanceTimersByTimeAsync(5000);
  expect(await left).toEqual([slow]);
});

it('keeps every tab and ignores a late save when the user stays', async () => {
  vi.useFakeTimers();
  const slow = savingTab();
  const ask = vi.fn((_late, _failed, answer: (leave: boolean) => void) => answer(false));
  const left = saveTogether([slow], 5000, ask);
  await vi.advanceTimersByTimeAsync(5000);
  expect(await left).toBeNull();
  slow.finish(false);
  await vi.advanceTimersByTimeAsync(10);
  expect(ask).toHaveBeenCalledTimes(1);
});

it('does not wait for the limit when a save has failed', async () => {
  vi.useFakeTimers();
  const [slow, full] = [savingTab(), savingTab()];
  const ask = vi.fn();
  void saveTogether([slow, full], 5000, ask);
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  full.fail(new Error('worker gone'));
  await vi.advanceTimersByTimeAsync(10);
  expect(log).toHaveBeenCalledTimes(1);
  expect(ask).not.toHaveBeenCalled();
  slow.finish(true);
  await vi.advanceTimersByTimeAsync(10);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(ask.mock.calls[0][0]).toEqual([full]);
  expect(ask.mock.calls[0][1].has(full)).toBe(true);
});

it('knows what the engine works on and since when', async () => {
  vi.useFakeTimers();
  const worker = Object.assign(new EventTarget(), { postMessage: vi.fn(), terminate: vi.fn() });
  const say = (data: object) => worker.dispatchEvent(new MessageEvent('message', { data }));
  const instance = new RizinInstance(worker as unknown as Worker);
  expect(instance.busySince).toBeNull();
  const start = performance.now();
  const reading = instance.readFileSlice(0, 4);
  vi.advanceTimersByTime(1000);
  const analysis = instance.startAnalysis();
  say({ event: 'job', job: { ...job, id: 'a' } });
  vi.advanceTimersByTime(2000);
  expect(instance.waiting).toEqual(['readFileSlice', 'startAnalysis']);
  expect(instance.busySince).toBe(start);
  say({ id: 1, ok: false, error: 'out of range' });
  await expect(reading).rejects.toThrow('out of range');
  expect(instance.waiting).toEqual(['startAnalysis']);
  expect(instance.busySince).toBe(start + 3000);
  // a cancel is answered out of turn.
  const cancel = instance.cancelAnalysis();
  vi.advanceTimersByTime(3000);
  say({ id: 3, ok: false, error: 'late' });
  await expect(cancel).rejects.toThrow('late');
  expect(instance.busySince).toBe(start + 3000);
  instance.abandon();
  await expect(analysis).rejects.toThrow('The engine was closed.');
  expect(instance.busySince).toBeNull();
});
