import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeChanges, hasUnsavedWork, saveBeforeClose, saveTogether } from '../closing';
import { RizinInstance } from '../RizinInstance';
import type { AnalysisJob } from '../../context/types';
import type { SaveIssue } from '../rizinProtocol';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const idle = { pendingSave: false, saveIssue: null, job: null, changing: false };
const job = { status: 'analyzing' } as AnalysisJob;

it('only waits for a tab that can lose something', () => {
  expect(hasUnsavedWork(idle)).toBe(false);
  expect(hasUnsavedWork({ ...idle, job: { ...job, status: 'idle' } })).toBe(false);
  expect(hasUnsavedWork({ ...idle, pendingSave: true })).toBe(true);
  expect(hasUnsavedWork({ ...idle, saveIssue: { kind: 'quota', message: 'full' } })).toBe(true);
  expect(hasUnsavedWork({ ...idle, job })).toBe(true);
  expect(hasUnsavedWork({ ...idle, changing: true })).toBe(true);
});

it('names what is changed, saved and downloaded one by one', () => {
  const none = { bytes: false, analysis: false, download: false };
  const text = (changes: Partial<typeof none>, pendingSave = false, temporary = false, kind?: SaveIssue['kind']) =>
    describeChanges({ changes: { ...none, ...changes }, pendingSave, temporary, saveIssue: kind && { kind, message: 'why' } }).split('\n');
  expect(text({})).toEqual(['Bytes: as in the original file', 'Analysis and notes: as in the last snapshot', 'Project: saved']);
  expect(text({ bytes: true, analysis: true, download: true }, true)).toEqual([
    'Bytes: edited, not downloaded yet', 'Analysis and notes: changed since the last snapshot', 'Project: not saved yet',
  ]);
  expect(text({ bytes: true })[0]).toBe('Bytes: edited and downloaded');
  expect(text({ bytes: true, download: true })[0]).toBe('Bytes: edited, not downloaded yet');
  expect(text({}, false, true)).toEqual(['Bytes: as in the original file', 'Analysis and notes: only in memory']);
  const refused = (kind: SaveIssue['kind'], pendingSave = true) => text({}, pendingSave, false, kind).slice(1);
  expect(refused('missing')).toEqual(['Analysis and notes: only in this window', 'Project: no longer saved']);
  expect(refused('conflict')).toEqual(['Analysis and notes: changed since the last snapshot', 'Project: another window saved a newer version']);
  expect(refused('conflict', false)).toEqual(['Analysis and notes: as in the last snapshot', 'Project: another window saved a newer version']);
  expect(refused('quota')).toEqual(['Analysis and notes: changed since the last snapshot', 'Project: not saved yet']);
  expect(refused('storage', false)).toEqual(['Analysis and notes: as in the last snapshot', 'Project: not saved']);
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
  expect(instance.changing).toBe(true);
  expect(instance.busySince).toBe(start);
  say({ id: 1, ok: false, error: 'out of range' });
  await expect(reading).rejects.toThrow('out of range');
  expect(instance.waiting).toEqual(['startAnalysis']);
  expect(instance.busySince).toBe(start + 3000);
  const cancel = instance.cancelAnalysis();
  vi.advanceTimersByTime(3000);
  say({ id: 3, ok: false, error: 'late' });
  await expect(cancel).rejects.toThrow('late');
  expect(instance.busySince).toBe(start + 3000);
  instance.abandon();
  await expect(analysis).rejects.toThrow('The engine was closed.');
  expect(instance.busySince).toBeNull();
});

describe('a listing that ends its engine or does not stop', () => {
  const start = async (temporary = false) => {
    vi.useFakeTimers();
    vi.stubGlobal('crossOriginIsolated', true);
    const worker = Object.assign(new EventTarget(), { postMessage: vi.fn(), terminate: vi.fn() });
    const say = (data: object) => worker.dispatchEvent(new MessageEvent('message', { data }));
    const instance = new RizinInstance(worker as unknown as Worker);
    void instance.open({ id: 'p', name: 'p', data: new Uint8Array(4), temporary, tab: {} } as never).catch(() => undefined);
    say({ id: 1, ok: false, error: 'not needed here' });
    await vi.advanceTimersByTimeAsync(0);
    const listing = instance.getDecompilation(0x1000, 'auto');
    const ended = listing.catch((error: Error) => error.message);
    return { instance, say, listing, ended };
  };
  const overflow = { event: 'progress', phase: 'error', message: 'Rizin stopped unexpectedly (Maximum call stack size exceeded). Reopen the last saved version.', command: 'pdgj @ 0x1000' };
  afterEach(() => vi.unstubAllGlobals());

  it('is not started again, neither by its name nor by the automatic choice', async () => {
    const { instance, say, ended } = await start();
    const { currentFile } = instance;
    let seen: unknown;
    instance.onStateChanged(() => { seen = [instance.endedBy?.engine, instance.lost]; });
    say(overflow);
    expect(await ended).toContain('Maximum call stack');
    expect(seen).toEqual(['pdg', false]);
    const next = await start();
    Object.assign(next.instance.currentFile!, { tab: (currentFile as { tab?: object }).tab });
    for (const engine of ['auto', 'pdg'] as const) expect(next.instance.haltedAt(0x1000, engine)).toMatchObject({ engine: 'pdg', lost: false });
    expect(next.instance.haltedAt(0x1000, 'pdd')).toBeUndefined();
    next.instance.startAgain(0x1000, 'auto');
    expect(next.instance.haltedAt(0x1000, 'auto')).toBeUndefined();
  });

  it('says that changes may be lost only when some were not saved', async () => {
    const { instance, say, ended } = await start();
    say({ event: 'persistence', issue: null, head: null, pending: true });
    say(overflow);
    await ended;
    expect(instance.lost).toBe(true);
    const waiting = await start();
    void waiting.instance.editAnnotation({} as never).catch(() => undefined);
    waiting.say(overflow);
    await waiting.ended;
    expect(waiting.instance.lost).toBe(true);
    const reading = await start();
    for (const asked of [reading.instance.executeCommand('ecHj'), reading.instance.projectFiles(), reading.instance.fileMaps(), reading.instance.getXrefs(0x1000)]) void asked.catch(() => undefined);
    reading.say(overflow);
    await reading.ended;
    expect(reading.instance.lost).toBe(false);
    const running = await start();
    void running.instance.executeCommand('CCu later @ 0x1000').catch(() => undefined);
    expect(running.instance.changing).toBe(true);
    running.say(overflow);
    await running.ended;
    expect(running.instance.lost).toBe(true);
  });

  it('gives a stopped listing ten seconds, and never an engine with something unsaved', async () => {
    const { instance, listing } = await start();
    expect(instance.stop(listing.id)).toBe(true);
    expect(instance.haltedAt(0x1000, 'auto')).toEqual({ engine: 'auto', lost: false });
    await vi.advanceTimersByTimeAsync(9900);
    expect(instance.stuck).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(instance.stuck).toBe(true);
    void instance.editAnnotation({} as never).catch(() => undefined);
    expect(instance.stuck).toBe(false);
    instance.abandon();
  });
});
