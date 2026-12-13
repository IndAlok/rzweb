import { expect, vi } from 'vitest';
import { plainSignature } from '../../../../mcp/src/analysisInspection';
import { countText } from '../../../../mcp/src/passes';
import { decodeExtras } from '../../../../mcp/src/projectExtras';
import {
  createContext, getContext, getRevision, listContexts, listRevisionMeta, readLog, recordAnalysisJob, recordAnalysisStage, setStorageLimits, storageReport, toggleBookmark,
} from '../contextStore';
import { analysisNote } from '../analysisNote';
import { readProject } from '../projectBundle';
import type { CommandReport } from '../../../../mcp/src/command';
import { FileBytes } from '../../../../mcp/src/fileBytes';
import type { RizinInstanceConfig, RizinWorkerEvent } from '../rizinProtocol';
import type { RizinSession } from '../rizinSession';
import type { RzFunction } from '../../../types/rizin';
import { stripAnsi } from '../../utils/format';
import { fixture, startSession, withEngine } from './engine';
import { FileReaderSync, largeFile } from './fileReaderSync';

const main = '0x401115';
const mainOffset = 0x1115;
const target = { arch: 'x86', bits: 64, bigEndian: false, base: '0x4000' } as const;

interface Internals {
  emit: (event: RizinWorkerEvent) => void;
  nativeApi: { query: (id: number, command: string, limit: number) => CommandReport };
  slowStageMs: number;
}

async function open(config: RizinInstanceConfig = {}, name = 'tiny', data = fixture(name)) {
  const session = await startSession();
  await session.open({ name, data }, { enableCache: false, deferAnalysis: true, ...config });
  const engine = async (command: string) => stripAnsi(await session.executeCommand(command)).trim();
  return { session, engine, internals: session as unknown as Internals };
}

const saved = (name = 'tiny') => createContext({ name, data: fixture(name) });
const names = (session: RizinSession) => session.listFunctions({ limit: 500 }).items.map(fn => fn.name);
function fullStorage() {
  const add = IDBObjectStore.prototype.add;
  return vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, value) {
    if (this.name === 'revisions') throw new DOMException('Quota exceeded', 'QuotaExceededError');
    return add.call(this, value);
  });
}

withEngine('reopens locked after a project was saved unlocked', async ({ onTestFinished }) => {
  const { id } = await saved();
  const first = await open({ contextId: id });
  first.session.setWriteMode(true);
  expect(first.session.patchFile(mainOffset, '90').ok).toBe(true);
  expect(await first.session.checkpoint()).toBe(true);
  await first.session.close();
  const { session, engine } = await open({ contextId: id });
  onTestFinished(() => session.close());
  expect(session.snapshot().writeMode).toBe(false);
  await engine(`wx cc @ ${main}`).catch(() => undefined);
  expect(await engine(`p8 1 @ ${main}`)).toBe('90');
  expect(session.snapshot()).toMatchObject({ writeMode: false, isDirty: false });
});

withEngine('saves and lists work whose function list is above the limit for terminal output', async ({ onTestFinished }) => {
  const { id } = await saved();
  const small = await open({ contextId: id, maxOutputBytes: 1024 });
  const job = await small.session.startAnalysisJob();
  expect(job).toMatchObject({ status: 'idle', phase: 'idle' });
  expect(job!.message).toMatch(/^Analysis complete\. \d+ functions/);
  expect(names(small.session)).toContain('main');
  expect((await getContext(id))!.job).toBe('idle');
  await small.engine(`CCu reviewed @ ${main}`);
  expect(await small.session.flush()).toBe(true);
  await small.session.editAnnotation({ kind: 'function', address: main, value: 'start_here' });
  const [head] = await listRevisionMeta(id);
  await small.session.importProject((await getRevision(head.id))!.rzdb, head.id);
  await small.session.close();
  const { session, engine } = await open({ contextId: id });
  onTestFinished(() => session.close());
  expect(session.snapshot().analysisState).toBe('complete');
  expect(names(session)).toContain('start_here');
  expect(await engine(`CC. @ ${main}`)).toBe('reviewed');
});

withEngine('keeps the stages that finished before one failed', async ({ onTestFinished }) => {
  const { id } = await saved();
  const { session, internals } = await open({ contextId: id });
  onTestFinished(() => session.close());
  const { query } = internals.nativeApi;
  internals.nativeApi.query = (sid, command, limit) => command === 'aaa'
    ? { output: '', status: 'error', error: 'no memory', outputBytes: 0, truncated: false, invalidUtf8: false }
    : query(sid, command, limit);
  const failed = await session.startAnalysisJob();
  expect(failed).toMatchObject({ status: 'failed', message: 'aaa failed: no memory. The results of aa were kept.' });
  expect(names(session)).toContain('entry0');
  const context = (await getContext(id))!;
  expect(context.job).toBe('failed');
  expect((await getRevision(context.currentRevisionId!))!.achievedDepth).toBe(1);
  internals.nativeApi.query = query;
  expect(await session.startAnalysisJob()).toMatchObject({ status: 'idle', phase: 'idle' });
  expect((await getContext(id))!.job).toBe('idle');
});

withEngine('saves a slow stage before the next one starts', async ({ onTestFinished }) => {
  const { id } = await saved();
  const { session, internals } = await open({ contextId: id });
  onTestFinished(() => session.close());
  internals.slowStageMs = 0;
  let before: Promise<unknown> | undefined;
  internals.emit = event => {
    if (event.event !== 'job' || event.job.phase !== 'aaa') return;
    before = getContext(id).then(async context => [context!.job, (await getRevision(context!.currentRevisionId!))!.achievedDepth]);
  };
  expect(await session.startAnalysisJob()).toMatchObject({ status: 'idle', phase: 'idle' });
  expect(await before).toEqual(['analyzing', 1]);
  const saves = async () => (await listRevisionMeta(id)).filter(revision => revision.reason === 'analysis').length;
  expect(await saves()).toBe(2);
  expect((await readLog(id))!.map(({ text }) => text.split('.')[0])).toEqual(['Analysis: aa', 'Analysis: aaa']);
  expect(await session.startAnalysisJob()).toMatchObject({ status: 'idle', phase: 'idle' });
  expect(await saves()).toBe(2);
  expect((await getContext(id))!.job).toBe('idle');
});

withEngine.for([[1, 'idle'], [2, 'cancelled']] as const)(
  'cancels depth %i during its first stage', async ([analysisDepth, phase], { onTestFinished }) => {
    const { id } = await saved();
    const { session, internals } = await open({ contextId: id, analysisDepth });
    onTestFinished(() => session.close());
    internals.emit = event => {
      if (event.event === 'job' && event.job.phase === 'aa') session.cancelAnalysisJob(event.job.id);
    };
    expect(await session.startAnalysisJob()).toMatchObject({ status: 'idle', phase });
    const context = (await getContext(id))!;
    expect(context.job).toBe('idle');
    expect((await getRevision(context.currentRevisionId!))!.achievedDepth).toBe(1);
  });

withEngine('counts the calls to a function without the jumps inside it', async ({ onTestFinished }) => {
  const { session } = await open({}, 'debug-pie');
  onTestFinished(() => session.close());
  await session.startAnalysisJob();
  const calls = Object.fromEntries((session.snapshotAnalysis()!.functions as RzFunction[]).map(fn => [fn.name, fn.calls]));
  expect([calls['dbg.sum'], calls['dbg.main'], calls['sym.imp.printf']]).toEqual([2, 0, 1]);
});

withEngine('says that a change is saved as soon as it is, before the running request ends', async ({ onTestFinished }) => {
  const { id } = await saved();
  const { session, internals } = await open({ contextId: id });
  onTestFinished(() => session.close());
  const pending: boolean[] = [];
  internals.emit = event => { if (event.event === 'persistence') pending.push(event.pending); };
  await session.executeCommand('f+ kept @ 0');
  expect(await session.flush()).toBe(true);
  expect([pending[0], pending.at(-1)]).toEqual([true, false]);
});

withEngine('marks reports as stale after a byte edit', async ({ onTestFinished }) => {
  const { session, internals } = await open();
  onTestFinished(() => session.close());
  await session.startAnalysisJob();
  const events: string[] = [];
  internals.emit = event => events.push(event.event);
  session.setWriteMode(true);
  session.patchFile(mainOffset, '90');
  expect(session.snapshotAnalysis()!.reports).toMatchObject({
    functions: { status: 'stale' }, strings: { status: 'stale' }, sections: { status: 'stale' },
  });
  expect(events).toContain('analysisChanged');
});

withEngine('shows the start of a listing that is above the output limit', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  const data = new Uint8Array(3000).fill(0xf8);
  data[data.length - 1] = 0xc3;
  await session.open({ name: 'long.bin', data, target }, { deferAnalysis: true, maxOutputBytes: 64 * 1024 });
  await session.executeCommand('af @ 0x4000');
  const { disasm, message } = await session.getFunctionDetails('0x4000');
  expect(disasm).toHaveLength(64);
  expect(message).toContain('above the 64 KiB output limit. Showing its first 64 instructions.');
});

withEngine('waits for scripts and reports what they throw later', async ({ onTestFinished }) => {
  const { session } = await open();
  onTestFinished(() => session.close());
  const later = (body: string) => `await new Promise((done, stop) => setTimeout(() => ${body}, 5))`;
  expect(await session.runScript('return ' + later('done(rz.cmd("%v 41+1").trim())'), 'js')).toEqual({ output: '0x2a' });
  expect(await session.runScript('rz.cmd("s main"); ' + later('stop(new Error("late"))'), 'js'))
    .toEqual({ output: '', error: 'late\nChanges made before this error were kept.', line: 1 });
});

withEngine('survives an error in a timer that a script left behind', async ({ onTestFinished }) => {
  const worker = new EventTarget();
  vi.stubGlobal('addEventListener', worker.addEventListener.bind(worker));
  onTestFinished(() => void vi.unstubAllGlobals());
  const { session } = await open();
  onTestFinished(() => session.close());
  const fail = (message: string) => {
    const event = Object.assign(new Event('error', { cancelable: true }), { error: new Error(message) });
    worker.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(fail('not a script')).toBe(false);
  const running = session.runScript('await new Promise(() => {})', 'js');
  expect(fail('inside')).toBe(true);
  expect(await running).toEqual({ output: '', error: 'inside' });
  expect([fail('after'), fail('after')]).toEqual([true, true]);
  expect(session.allNotices.filter(notice => notice.code === 'script-error')).toMatchObject([{ detail: 'after' }]);
});

withEngine('keeps views on virtual addresses whatever the terminal selected', async ({ onTestFinished }) => {
  const { id } = await saved();
  const first = await open({ contextId: id });
  await first.session.startAnalysisJob();
  await first.engine('e io.va=false');
  expect((await first.session.getFunctionDetails(main)).disasm).toBeTruthy();
  expect(first.session.readMemory(main, 4)).toEqual(first.session.readFileSlice(mainOffset, 4));
  expect(await first.engine('e io.va')).toBe('false');
  await first.engine('CCu reviewed @ 0x1115');
  await first.session.close();
  const { session, engine } = await open({ contextId: id });
  onTestFinished(() => session.close());
  expect(await engine('e io.va')).toBe('true');
});

withEngine('saves pending edits before it restores an older revision', async ({ onTestFinished }) => {
  const { id } = await saved();
  const { session, engine } = await open({ contextId: id });
  onTestFinished(() => session.close());
  await session.startAnalysisJob();
  const [analyzed] = await listRevisionMeta(id);
  await engine(`CCu unsaved @ ${main}`);
  const restore = async (revision: string) => session.importProject((await getRevision(revision))!.rzdb, revision);
  await restore(analyzed.id);
  expect(await engine(`CC. @ ${main}`)).toBe('');
  const history = await listRevisionMeta(id);
  expect(history.map(row => row.reason)).toEqual(['restore', 'park', 'analysis', 'open']);
  await restore(history[1].id);
  expect(await engine(`CC. @ ${main}`)).toBe('unsaved');
});

withEngine('refuses a raw project whose addresses the open file does not have', async ({ onTestFinished }) => {
  const other = await open({}, 'high.elf');
  await other.session.startAnalysisJob();
  const foreign = await other.session.exportProject('raw');
  await other.session.close();
  const { id } = await saved();
  const { session } = await open({ contextId: id });
  onTestFinished(() => session.close());
  await session.startAnalysisJob();
  const [functions, history] = [names(session), await listRevisionMeta(id)];
  await expect(session.importProject(foreign)).rejects.toThrow('saved from another file');
  expect(names(session)).toEqual(functions);
  expect(await listRevisionMeta(id)).toEqual(history);
  const unnamed = (project: Uint8Array) =>
    new TextEncoder().encode(new TextDecoder().decode(project).replace(/^rzweb=.*\n/m, ''));
  await expect(session.importProject(unnamed(foreign))).rejects.toThrow('does not have');
  const own = await session.exportProject('raw');
  const shown = names(session);
  const file = new TextDecoder().decode(own).indexOf('/core/file\n') + 11;
  const damage = 'This Rizin project was cut off or changed. Copy or download it again, or save it again in Rizin. ';
  for (const [project, reason] of [[own.subarray(0, own.length >> 1), 'invalid content'], [own.map((byte, i) => i === file ? 0x9c : byte), 'UTF-8']] as const) {
    await expect(session.importProject(project)).rejects.toThrow(new RegExp(`^${damage}.*${reason}`));
    expect(names(session)).toEqual(shown);
  }
  await session.importProject(own);
  expect(session.allNotices).toEqual([]);
  await session.importProject(unnamed(own));
  expect(session.allNotices.map(notice => notice.code)).toEqual(['project-unverified']);
});

withEngine('refuses a raw project of a file with other bytes at the same addresses', async ({ onTestFinished }) => {
  const other = await open({}, 'changed');
  const foreign = await other.session.exportProject('raw');
  await other.session.close();
  const { id } = await saved();
  const { session } = await open({ contextId: id });
  onTestFinished(() => session.close());
  await expect(session.importProject(foreign)).rejects.toThrow('saved from another file');
});

withEngine('keeps the decoder of a file when a listing passes a bits hint', async ({ onTestFinished }) => {
  const { session, engine } = await open();
  onTestFinished(() => session.close());
  const listed = () => session.mappedPage('0x401020').instructions.map(row => row.text);
  const before = listed();
  await engine('aa; ahb 32 @ main; afl');
  await engine('pdj 32 @ entry0');
  expect(await engine('e asm.bits')).toBe('64');
  expect(listed()).toEqual(before);
  await engine('afB 32 @ main; s entry0');
  expect(await engine('afi @ main~bits')).toContain('32');
  expect(await engine('e asm.bits')).toBe('64');
  await engine('e asm.bits=32');
  expect(await engine('e asm.bits')).toBe('32');
});

withEngine('opens a file when the first save has no space', async ({ onTestFinished }) => {
  const { id } = await saved();
  const full = fullStorage();
  onTestFinished(() => full.mockRestore());
  const { session, engine } = await open({ contextId: id });
  onTestFinished(() => session.close());
  expect(await engine(`p8 1 @ ${main}`)).toBe('55');
  expect(session.snapshot()).toMatchObject({ isOpen: true, pendingSave: true, saveIssue: { kind: 'quota' } });
  full.mockRestore();
  expect(await session.flush()).toBe(true);
  expect(session.snapshot()).toMatchObject({ pendingSave: false, saveIssue: null });
  expect((await getContext(id))!.currentRevisionId).toBeTruthy();
});

withEngine('keeps an analysis pending when its save has no space', async ({ onTestFinished }) => {
  const { id } = await saved();
  const { session } = await open({ contextId: id });
  onTestFinished(() => session.close());
  const opened = (await getContext(id))!.currentRevisionId!;
  const full = fullStorage();
  onTestFinished(() => full.mockRestore());
  const message = 'Saving the analysis failed. The browser has no space for this version.';
  expect(await session.startAnalysisJob()).toMatchObject({ status: 'failed', message });
  expect(session.snapshot()).toMatchObject({ analysisState: 'complete', pendingSave: true, saveIssue: { kind: 'quota' } });
  await expect(session.flush()).rejects.toThrow('There is no room left in this browser');
  await expect(session.importProject((await getRevision(opened))!.rzdb, opened)).rejects.toThrow('Save or export your changes');
  expect(names(session)).toContain('main');
  expect((await getContext(id))!.currentRevisionId).toBe(opened);

  full.mockRestore();
  expect(await session.flush()).toBe(true);
  expect(session.snapshot()).toMatchObject({ pendingSave: false, saveIssue: null, job: { status: 'idle', phase: 'idle' } });
  const context = (await getContext(id))!;
  expect(context.job).toBe('idle');
  expect(await getRevision(context.currentRevisionId!)).toMatchObject({ achievedDepth: 2, change: expect.stringContaining('Analysis: aa') });
});

withEngine('refuses a v1 export that would lose the address mapping', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'raw.bin', data: Uint8Array.of(0x90, 0xc3), target }, { deferAnalysis: true });
  await expect(session.exportProject('legacy')).rejects.toThrow('address mapping');
  expect(await readProject(await session.exportProject())).toMatchObject({ metadata: { target } });
});

withEngine('keeps terminal writes after one missed every mapping', async ({ onTestFinished }) => {
  const { session, engine } = await open();
  onTestFinished(() => session.close());
  session.setWriteMode(true);
  await engine('wx 90 @ 0x10').catch(() => undefined);
  await engine(`wx 90 @ ${main}`);
  expect(session.readFileSlice(mainOffset, 1)).toEqual(Uint8Array.of(0x90));
  expect(session.snapshot().isDirty).toBe(true);
});

withEngine('saves a copy again after its edits return to an earlier state', async ({ onTestFinished }) => {
  const { id } = await saved();
  const { session, engine } = await open({ contextId: id });
  onTestFinished(() => session.close());
  await session.startAnalysisJob();
  await engine(`CCu temporary @ ${main}`);
  const copy = await session.forkLive('copy');
  await engine(`CC- @ ${main}`);
  expect(await session.flush()).toBe(true);
  await session.close();
  const again = await open({ contextId: copy.id });
  onTestFinished(() => again.session.close());
  expect(await again.engine(`CC. @ ${main}`)).toBe('');
});

withEngine('writes into an object file without storing its relocations', async ({ onTestFinished }) => {
  const { session, engine } = await open({}, 'a64.o');
  onTestFinished(() => session.close());
  const [move, call, load] = [0x4c, 0x50, 0x54];
  const at = (offset: number) => '0x' + (0x08000000 + offset).toString(16);
  const file = (offset: number) => Buffer.from(session.readFileSlice(offset, 4)).toString('hex');
  const [linked, unlinked] = [await engine(`p8 4 @ ${at(call)}`), file(call)];
  expect(linked).not.toBe(unlinked);
  session.setWriteMode(true);
  await engine(`wx 1f2003d5 @ ${at(move)}`);
  expect(session.patchFile(load, 'c0035fd6').ok).toBe(true);
  expect(await engine(`p8 12 @ ${at(move)}`)).toBe('1f2003d5' + linked + 'c0035fd6');
  expect([file(move), file(call), file(load)]).toEqual(['1f2003d5', unlinked, 'c0035fd6']);
  session.replayEdit('undo');
  session.replayEdit('undo');
  expect(session.readFileSlice(0, fixture('a64.o').length)).toEqual(fixture('a64.o'));
  expect(await engine(`p8 4 @ ${at(call)}`)).toBe(linked);
});

withEngine('reads the file reports again only when their source changed', async ({ onTestFinished }) => {
  const { session, engine, internals } = await open();
  onTestFinished(() => session.close());
  const { query } = internals.nativeApi;
  let scans = 0;
  let hashed = 0;
  internals.nativeApi.query = (id, command, limit) => {
    if (command === 'izzj') scans++;
    if (command === 'iTj') hashed++;
    return query(id, command, limit);
  };
  const listed = () => session.listStrings({ limit: 1000 }).items.length;
  const all = listed();
  await engine('p8 4 @@= main entry0');
  await engine('pd 1 | H').catch(() => undefined);
  expect([scans, listed()]).toEqual([0, all]);
  await engine('e search.str.min_length=12; oo');
  expect(scans).toBe(1);
  expect(listed()).toBeLessThan(all);
  session.setWriteMode(true);
  await engine(`wx 90 @ ${main}`);
  expect(scans).toBe(2);
  expect(hashed).toBe(0);
});

withEngine('scans a large file for strings only on request', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  const data = new Uint8Array(11 * 1024 * 1024);
  data.set(fixture('tiny'));
  data.set(new TextEncoder().encode('far behind every section'), 10 * 1024 * 1024);
  await session.open({ name: 'large', data }, { enableCache: false, deferAnalysis: true });
  const listed = () => session.listStrings({ contains: 'far behind' }).items.length;
  expect(session.snapshotAnalysis()!.reports!.strings).toMatchObject({ status: 'partial', command: 'izj' });
  expect(listed()).toBe(0);
  expect(session.reloadReport('strings')).toEqual({ status: 'ready', command: 'izzj' });
  expect(listed()).toBe(1);
});

withEngine('undoes an edit after the project was exported and imported again', async ({ onTestFinished }) => {
  const ctx = await saved();
  const { session } = await open({ contextId: ctx.id });
  await toggleBookmark(ctx.id, main, 'entry');
  const before = session.readFileSlice(mainOffset, 1)[0];
  session.setWriteMode(true);
  expect(session.patchFile(mainOffset, '90').ok).toBe(true);
  const bundle = (await readProject(await session.exportProject()))!;
  await session.close();
  const image = FileBytes.of(bundle.binary!);
  const { original, edits, ...workspace } = await decodeExtras(bundle, image);
  expect(bundle.binary![mainOffset]).toBe(0x90);
  const copy = await createContext({ ...workspace, name: 'copy', data: original!.whole(), image, editHistory: edits, rzdb: bundle.rzdb });
  expect(copy).toMatchObject({ artifactHash: ctx.artifactHash, bookmarks: [{ address: Number(main), name: 'entry' }] });
  const again = await open({ contextId: copy.id });
  onTestFinished(() => again.session.close());
  expect((await again.session.compareRevision()).ranges).toHaveLength(1);
  again.session.setWriteMode(true);
  again.session.replayEdit('undo');
  expect(again.session.readFileSlice(mainOffset, 1)[0]).toBe(before);
  expect((await again.session.compareRevision()).ranges).toHaveLength(0);
});

withEngine('refuses views and debugger commands that would wait forever', async ({ onTestFinished }) => {
  const { session, engine } = await open();
  onTestFinished(() => session.close());
  await engine('e scr.interactive=true').catch(() => undefined);
  await expect(engine('VV')).rejects.toThrow('Visual mode draws on a whole terminal');
  await expect(engine('(w; VV); .(w)')).rejects.toThrow('scr.interactive');
  await expect(engine('dc')).rejects.toThrow('running process');
  expect(await engine('%v 41+1')).toBe('0x2a');
});

withEngine('keeps names and signatures set by hand when the analysis is repeated', async ({ onTestFinished }) => {
  const { id } = await saved('dwarf4');
  const first = await open({ contextId: id }, 'dwarf4');
  await first.session.startAnalysisJob();
  const at = first.session.listFunctions({ limit: 500 }).items.find(fn => fn.name === 'dbg.area')!.addr;
  await first.session.editAnnotation({ kind: 'function', address: String(at), value: 'mine' });
  await first.engine(`afs int mine(char *hand) @ ${at}`);
  await first.engine('aaa');
  expect(names(first.session)).toContain('mine');
  await first.session.close();
  const { session, engine } = await open({ contextId: id }, 'dwarf4');
  onTestFinished(() => session.close());
  await engine('aaa');
  expect(plainSignature(await engine(`afs @ ${at}`))).toBe('int mine(char *hand);');
});

withEngine('unlocks a file without a recognised header', async ({ onTestFinished }) => {
  const { session, engine } = await open({}, 'plain', Uint8Array.from({ length: 64 }, (_, i) => i));
  onTestFinished(() => session.close());
  const at4 = () => session.readFileSlice(4, 1)[0];
  await engine('wx 90 @ 4').catch(() => undefined);
  expect(at4()).toBe(4);
  session.setWriteMode(true);
  await engine('wx 90 @ 4');
  expect(at4()).toBe(0x90);
  session.setWriteMode(false);
  await engine('wx cc @ 4').catch(() => undefined);
  expect([at4(), await engine('p8 1 @ 4')]).toEqual([0x90, '90']);
});

withEngine.for(['w0 9000000 @ 0x10000', 'r 0x100', ''])(
  'keeps the state before a change that is too large to undo (%s)', async (command, { onTestFinished }) => {
    const data = new Uint8Array(9.25 * 1024 * 1024).fill(0x55);
    data.set(fixture('tiny'));
    const { id } = await createContext({ name: 'large', data });
    const { session, engine, internals } = await open({ contextId: id }, 'large', data);
    onTestFinished(() => session.close());
    const notices: string[] = [];
    internals.emit = event => { if (event.event === 'notice') notices.push(event.notice.message); };
    session.setWriteMode(true);
    expect(session.patchFile(mainOffset, '90').ok).toBe(true);
    await engine('e io.va=false');
    if (command) await engine(command);
    else session.resizeFile(0x100);
    expect(session.snapshot().edits).toEqual({ undo: false, redo: false });
    expect(await session.flush()).toBe(true);
    expect(notices).toEqual(['This change is too large to undo. The state before it is in the project history.']);
    const history = await listRevisionMeta(id);
    const before = (await getRevision(history.find(revision => revision.reason === 'manual')!.id))!;
    const image = before.image!.whole();
    expect([image.length, image[mainOffset], image[0x20000]]).toEqual([data.length, 0x90, 0x55]);
    expect((await getContext(id))!.currentRevisionId).toBe(history[0].id);
    expect(history[0].id).not.toBe(before.id);
    await session.importProject(before.rzdb, before.id);
    expect(session.snapshot().edits).toEqual({ undo: true, redo: false });
    session.setWriteMode(true);
    session.replayEdit('undo');
    expect((await session.compareRevision()).changed).toBe(0);
  });

withEngine('inserts, removes and fills bytes, and each of it can be undone', async ({ onTestFinished }) => {
  const { session, engine } = await open();
  onTestFinished(() => session.close());
  const data = fixture('tiny');
  const now = () => [...session.readFileSlice(0, session.snapshot().imageSize)];
  expect(() => session.spliceFile(16, 0, 1, Uint8Array.of(1))).toThrow('Unlock');
  session.setWriteMode(true);
  const steps: [number, number, number, number[]][] = [[mainOffset, 4, 4, [0x90]], [data.length - 8, 0, 5, [1, 2]], [data.length - 6, 3, 0, []]];
  const states = [[...data]];
  for (const [offset, removed, size, pattern] of steps) {
    const next = states[states.length - 1].slice();
    next.splice(offset, removed, ...Array.from({ length: size }, (_, i) => pattern[i % pattern.length]));
    session.spliceFile(offset, removed, size, Uint8Array.from(pattern));
    expect(now()).toEqual(next);
    states.push(next);
  }
  expect(await engine(`p8 4 @ ${main}`)).toBe('90909090');
  const saved = new Uint8Array(await (await session.exportRange(mainOffset - 4, 8)).arrayBuffer());
  expect([...saved]).toEqual(states[3].slice(mainOffset - 4, mainOffset + 4));
  for (const state of states.slice(0, -1).reverse()) {
    session.replayEdit('undo');
    expect(now()).toEqual(state);
  }
  for (const state of states.slice(1)) {
    session.replayEdit('redo');
    expect(now()).toEqual(state);
  }
  session.replayEdit('undo');
  session.spliceFile(mainOffset, 4, 4, Uint8Array.of(0x90));
  expect(session.snapshot().edits).toEqual({ undo: true, redo: true });
});

withEngine('returns to the original bytes in one step that can be undone', async ({ onTestFinished }) => {
  const { session } = await open();
  onTestFinished(() => session.close());
  const size = session.snapshot().imageSize;
  expect(() => session.resetImage()).toThrow('Unlock');
  session.setWriteMode(true);
  session.patchFile(mainOffset, '90');
  session.patchFile(16, 'ff');
  const changed = async () => [(await session.compareRevision()).changed, session.snapshot().imageSize];
  session.resetImage();
  expect(await changed()).toEqual([0, size]);
  session.replayEdit('undo');
  expect(await changed()).toEqual([2, size]);
  session.resizeFile(size + 32, 0xcc);
  session.resetImage();
  expect(await changed()).toEqual([0, size]);
  session.replayEdit('undo');
  expect(await changed()).toEqual([34, size + 32]);
});

withEngine('says why rizin could not read a report', async ({ onTestFinished }) => {
  const { session, internals: { nativeApi } } = await open();
  onTestFinished(() => session.close());
  const { query } = nativeApi;
  const error = 'bin_file_strings: search interval size (0x7810000) exceeds max region size (0x6400000).';
  let refused = ['izzj'];
  nativeApi.query = (id, command, limit) => ({ ...query(id, command, limit), ...(refused.includes(command) && { output: '', error }) });
  expect(session.reloadReport('strings').message).toBe(`izzj was unavailable. ${error} Showing izj with narrower coverage.`);
  refused = ['izzj', 'izj'];
  expect(session.reloadReport('strings').message).toBe(`Rizin returned no usable strings report. ${error} Showing the last successful result.`);
});

async function openPicked(onTestFinished: (done: () => Promise<void>) => void) {
  vi.stubGlobal('FileReaderSync', FileReaderSync);
  const file = largeFile(101 * 2 ** 20);
  const session = await startSession();
  onTestFinished(async () => {
    await session.close();
    vi.unstubAllGlobals();
  });
  await session.open({ name: file.name, data: file }, { enableCache: false, deferAnalysis: true });
  session.setWriteMode(true);
  expect(session.patchFile(5, 'cc').ok).toBe(true);
  return { file, session };
}

withEngine('saves a part of a large file in pieces, and the edit still counts as not downloaded', async ({ onTestFinished }) => {
  const { file, session } = await openPicked(onTestFinished);
  const start = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const { data } = await session.exportBinary(undefined, { offset: 4, size: file.size - 6 });
  expect(data.size).toBe(file.size - 6);
  expect([...new Uint8Array(await data.slice(0, 4).arrayBuffer())]).toEqual([start[4], 0xcc, start[6], start[7]]);
  expect(session.snapshot().pendingDownload).toBe(true);
});

withEngine('refuses to save a picked file that is gone, and still counts its edit as not downloaded', async ({ onTestFinished }) => {
  const { file, session } = await openPicked(onTestFinished);
  const gone = vi.spyOn(file, 'slice').mockReturnValue({ arrayBuffer: async () => { throw new DOMException('gone', 'NotReadableError'); } } as unknown as Blob);
  await expect(session.exportBinary()).rejects.toThrow('disk.img was changed, moved or deleted while it was open. Open it again.');
  expect(session.snapshot().pendingDownload).toBe(true);
  gone.mockRestore();
  expect((await session.exportBinary()).data.size).toBe(file.size);
  expect(session.snapshot().pendingDownload).toBe(false);
});

withEngine('tells changed bytes, new analysis, open saves and missing downloads apart', async ({ onTestFinished }) => {
  const { id } = await saved();
  const first = await open({ contextId: id });
  const flags = (session: RizinSession) => {
    const { changedBytes, changedAnalysis, pendingSave, pendingDownload } = session.snapshot();
    return Object.entries({ changedBytes, changedAnalysis, pendingSave, pendingDownload }).filter(([, on]) => on).map(([name]) => name);
  };
  expect(flags(first.session)).toEqual([]);
  await first.engine(`CCu reviewed @ ${main}`);
  await first.session.flush();
  expect(flags(first.session)).toEqual(['changedAnalysis']);
  first.session.setWriteMode(true);
  first.session.patchFile(mainOffset, '90');
  expect(flags(first.session)).toEqual(['changedBytes', 'changedAnalysis', 'pendingSave', 'pendingDownload']);
  await first.session.checkpoint();
  expect(flags(first.session)).toEqual(['changedBytes', 'pendingDownload']);
  await first.session.close();
  const second = await open({ contextId: id });
  expect(flags(second.session)).toEqual(['changedBytes', 'pendingDownload']);
  await second.session.exportBinary();
  expect(flags(second.session)).toEqual(['changedBytes']);
  await second.engine(`CCu again @ ${main}`);
  await second.session.close();
  const { session } = await open({ contextId: id });
  onTestFinished(() => session.close());
  expect(flags(session)).toEqual(['changedBytes', 'changedAnalysis']);
  session.setWriteMode(true);
  session.patchFile(mainOffset + 1, '90');
  expect(flags(session)).toContain('pendingDownload');
  session.replayEdit('undo');
  expect(flags(session)).not.toContain('pendingDownload');
  session.replayEdit('undo');
  expect(flags(session)).not.toContain('changedBytes');
});

withEngine.for(['with', 'without'])('does not repeat an analysis that ended with its worker, %s web locks', async (kind, { onTestFinished }) => {
  if (kind === 'without') vi.stubGlobal('navigator', {});
  onTestFinished(() => { vi.unstubAllGlobals(); });
  const { id } = await saved();
  await recordAnalysisJob(id, 'gone', 'analyzing');
  await recordAnalysisStage(id, 'gone', 'aaa');
  const listed = async () => (await listContexts()).find(ctx => ctx.id === id)!;
  const ended = 'Analysis ended unexpectedly during aaa.';
  expect(await listed()).toMatchObject({ job: 'failed', jobDetail: ended });
  const { session, internals } = await open({ contextId: id });
  onTestFinished(() => session.close());
  expect(session.snapshot()).toMatchObject({ analysisState: 'partial', job: { status: 'failed', message: ended } });
  const during: string[] = [];
  let looked: Promise<unknown> = Promise.resolve();
  internals.emit = event => {
    if (event.event !== 'job' || event.job.phase !== 'aaa') return;
    looked = listed().then(ctx => during.push(ctx.job));
  };
  expect(await session.startAnalysisJob()).toMatchObject({ status: 'idle', phase: 'idle' });
  await looked;
  expect(['analyzing', 'idle']).toContain(during[0]);
  expect((await listed()).job).toBe('idle');
  expect((await listed()).jobDetail).toBeUndefined();
});

function stopAfter(session: RizinSession, checks: number) {
  const signal = { checks, armed: true };
  session.stop = { requested: () => signal.armed && signal.checks-- <= 0, clear: () => { signal.armed = false; } };
  return signal;
}

withEngine.for([0, 40, 400])('undoes an analysis stage that was stopped after %i checks', async (checks, { onTestFinished }) => {
  const { id } = await saved('optimized');
  const resumed = (await saved('optimized')).id;
  const start = await open({ contextId: resumed, analysisDepth: 1 }, 'optimized');
  await start.session.startAnalysisJob();
  const first = await start.engine('aflj');
  await start.session.close();
  const next = await open({ contextId: resumed, analysisDepth: 2 }, 'optimized');
  await next.session.startAnalysisJob();
  const second = await next.engine('aflj');
  await next.session.close();
  const { session, engine, internals } = await open({ contextId: id, analysisDepth: 2 }, 'optimized');
  onTestFinished(() => session.close());
  internals.emit = event => { if (event.event === 'job' && event.job.phase === 'aaa') stopAfter(session, checks); };
  expect(await session.startAnalysisJob()).toMatchObject({
    status: 'idle', phase: 'cancelled', message: 'Analysis was stopped. The unfinished aaa was undone.',
  });
  expect(await engine('aflj')).toBe(first);
  expect(session.snapshot().analysisState).toBe('partial');
  expect((await getRevision((await getContext(id))!.currentRevisionId!))!.achievedDepth).toBe(1);
  internals.emit = () => {};
  expect(await session.startAnalysisJob()).toMatchObject({ status: 'idle', phase: 'idle' });
  expect(await engine('aflj')).toBe(second);
});

withEngine('a stopped analysis keeps the counts of its finished stage and names what is missing', async ({ onTestFinished }) => {
  const { id } = await saved('optimized');
  const first = await open({ contextId: id, analysisDepth: 2 }, 'optimized');
  const messages: string[] = [];
  first.internals.emit = event => {
    if (event.event !== 'job') return;
    messages.push(event.job.message);
    if (event.job.phase === 'aaa') stopAfter(first.session, 0);
  };
  await first.session.startAnalysisJob();
  await first.session.close();
  const { session } = await open({ contextId: id, analysisDepth: 2 }, 'optimized');
  onTestFinished(() => session.close());
  const { analysisState: state, analyzed, job } = session.snapshot();
  expect(analyzed).toMatchObject({ depth: 1, wanted: 2 });
  expect(Object.keys(analyzed.runs)).toEqual(['aa']);
  const counts = countText(analyzed.runs.aa!);
  expect(counts).toMatch(/^12 functions, \d+ references, \d+% of the code in functions$/);
  expect(messages).toContain(`Running aaa. So far ${counts}.`);
  expect(analysisNote({ state, analyzed, job, edited: false, stopped: false })?.detail)
    .toBe(`So far ${counts}. Still missing: functions that only calls lead to, references, names, variable types and classes (aaa).`);
  expect((await listRevisionMeta(id))[0].change).toContain(`Analysis: aa. ${counts}. Took `);
});

withEngine('does not repeat a first stage that was stopped by hand', async ({ onTestFinished }) => {
  const { id } = await saved('optimized');
  const first = await open({ contextId: id }, 'optimized');
  first.internals.emit = event => { if (event.event === 'job' && event.job.phase === 'aa') stopAfter(first.session, 0); };
  const message = 'Analysis was stopped. The unfinished aa was undone.';
  expect(await first.session.startAnalysisJob()).toMatchObject({ status: 'idle', phase: 'cancelled', message });
  await first.session.close();
  const { session } = await open({ contextId: id }, 'optimized');
  onTestFinished(() => session.close());
  expect(session.snapshot()).toMatchObject({ analysisState: 'partial', job: { status: 'idle', phase: 'cancelled', message } });
  expect(await session.startAnalysisJob()).toMatchObject({ status: 'idle', phase: 'idle' });
  expect((await getContext(id))!.jobDetail).toBeUndefined();
});

withEngine('stops a terminal command and runs the next one', async ({ onTestFinished }) => {
  const { session } = await open({}, 'optimized');
  onTestFinished(() => session.close());
  // rizin checks 5,000 times before the first line.
  stopAfter(session, 7_000);
  const stopped = await session.executeCommandDetailed('pd 5000');
  expect(stopped).toMatchObject({ interrupted: true, error: 'Stopped before it finished.' });
  expect(stopped.output.split('\n').length).toBeGreaterThan(10);
  expect(await session.executeCommandDetailed('pd 20')).toMatchObject({ status: 'ok', error: undefined });
});

withEngine.for(['aesu 0x400900', 'aecu 0x400900', 'aeC 8 @ main', 'aec'])('stops an emulation that never arrives: %s', async (command, { onTestFinished }) => {
  const { session } = await open({}, 'functions.elf');
  onTestFinished(() => session.close());
  await session.executeCommandDetailed('oo+; wx ebfe @ main; aei; aeim; aeip @ main');
  stopAfter(session, 2_000);
  expect(await session.executeCommandDetailed(command)).toMatchObject({ interrupted: true, error: 'Stopped before it finished.' });
  expect(await session.executeCommandDetailed('ar rip')).toMatchObject({ error: undefined, output: expect.stringContaining('0x') });
});

withEngine('does not keep a graph that was stopped', async ({ onTestFinished }) => {
  const { session } = await open({}, 'optimized');
  onTestFinished(() => session.close());
  await session.startAnalysisJob();
  const largest = session.listFunctions({ limit: 1000 }).items.reduce((a, b) => a.size > b.size ? a : b);
  stopAfter(session, 5);
  await expect(session.getFunctionDetails(largest.addr, false, true)).rejects.toThrow('Stopped');
  const { disasm, graph } = await session.getFunctionDetails(largest.addr, false, true);
  expect((disasm as { ops: unknown[] }).ops.length).toBeGreaterThan(10);
  expect(graph).toBeDefined();
});

withEngine('answers as before after reads that were stopped', async () => {
  const views = (session: RizinSession) => {
    const { addr } = session.listFunctions({ limit: 1000 }).items.reduce((a, b) => a.size > b.size ? a : b);
    const listing = async (linear?: boolean) => ({ ...await session.getFunctionDetails(addr, linear), updatedAt: 0 });
    return {
      listing: () => listing(), linear: () => listing(true),
      pseudo: () => session.getDecompilation(addr), graph: () => session.getCallGraph(addr, 'neighborhood'),
      references: () => session.getXrefs(addr), briefing: () => session.functionBriefing(addr),
      fn: () => session.describeFunction(addr), instruction: () => session.describeInstruction(addr),
      overrides: () => session.describeDecodeOverrides(addr), memory: () => session.readMemory(addr, 4096),
      page: () => session.mappedPage(String(addr)), evidence: () => session.analysisSnapshot([addr]),
      symbols: () => session.searchRecords({ domain: 'symbols', query: 'a' }),
      report: () => session.reloadReport('strings'),
    };
  };
  const analyzed = async () => {
    const opened = await open({ analysisDepth: 2 }, 'optimized');
    await opened.session.startAnalysisJob();
    return { ...opened, state: () => opened.engine('elJ;aflj;axlj;s') };
  };
  const plain = await analyzed();
  const expected: Record<string, unknown> = {};
  for (const [name, read] of Object.entries(views(plain.session))) expected[name] = await read();
  const state = await plain.state();
  await plain.session.close();

  const { session, state: after } = await analyzed();
  let stops = 0;
  for (const [name, read] of Object.entries(views(session))) {
    for (const checks of [0, 2, 40]) {
      const signal = stopAfter(session, checks);
      await new Promise(done => done(read())).catch(error => { stops++; expect(String(error), name).toContain('Stopped'); });
      signal.armed = false;
    }
    expect(await read(), name).toEqual(expected[name]);
  }
  expect(stops).toBeGreaterThan(5);
  expect(await after()).toBe(state);
  await session.close();
});

withEngine.for([
  ['js', "rz.log('before'); for (let i = 0; i < 1000; i++) { try { rz.cmd('pd 200'); } catch { rz.log('caught'); } }", 'before'],
  ['js', "rz.log('before'); await new Promise(() => {}); rz.log('after');", 'before'],
  ['rz', 'echo before\naaa\necho after', 'before'],
] as const)('stops a %s script', async ([language, source, output], { onTestFinished }) => {
  const { session, engine } = await open({}, 'optimized');
  onTestFinished(() => session.close());
  const waits = source.includes('Promise');
  if (waits) setTimeout(() => session.endWait(), 50);
  else stopAfter(session, 200);
  const result = await session.runScriptAndRefresh(source, language);
  expect(result.error).toContain('The script was stopped');
  expect(result.output.split('\n').filter(line => ['before', 'after'].includes(line)).join()).toBe(output);
  expect(await engine('%v 1')).toBe('0x1');
});

withEngine('removes old autosaves above the storage limit and says so once', async ({ onTestFinished }) => {
  onTestFinished(() => setStorageLimits({ autosaves: 10, bytes: null }));
  const { id } = await saved();
  const { session, engine } = await open({ contextId: id });
  onTestFinished(() => session.close());
  await session.startAnalysisJob();
  const autosaves = async () => (await listRevisionMeta(id)).filter(revision => revision.reason === 'edits').length;
  const note = async (text: string) => {
    await engine(`CCu ${text} @ ${main}`);
    await session.flush();
  };
  for (let i = 0; i < 6; i++) await note('before' + i);
  const before = (await storageReport()).totalBytes;
  await createContext({ name: 'other', data: new Uint8Array(2 ** 20) });
  await setStorageLimits({ autosaves: 10, bytes: Math.round(before * 0.7) + 2 ** 20 });
  await note('one');
  await note('two');
  expect(await autosaves()).toBeLessThan(6);
  expect((await storageReport()).totalBytes).toBeLessThanOrEqual(before * 0.7 + 2 ** 20 + 1);
  expect(session.allNotices.filter(notice => notice.code === 'storage-limit')).toHaveLength(1);
});

withEngine('each revision says what was edited', async ({ onTestFinished }) => {
  const { id } = await saved();
  const { session, engine } = await open({ contextId: id });
  onTestFinished(() => session.close());
  const latest = async () => {
    expect(await session.flush()).toBe(true);
    return (await listRevisionMeta(id))[0].change;
  };
  await engine('af main @ ' + main);
  expect(await latest()).toBe('Command: af main @ ' + main);
  await session.editAnnotation({ kind: 'comment', address: main, value: 'checks\nthe key' });
  expect(await latest()).toBe(`Comment at ${main}: checks the key`);
  await session.editAnnotation({ kind: 'function', address: main, value: 'start_here' });
  expect(await latest()).toBe('Function main renamed to start_here');
  await session.flags('*', { kind: 'add', name: 'here', address: main, size: 1 });
  expect(await latest()).toBe('Flag here added at ' + main);
  await session.editInstruction(main, { kind: 'size', bytes: 1 });
  expect(await latest()).toBe(`Instruction size at ${main}: 1`);
  await session.editFunction(main, { kind: 'prototype', returns: 'int', parameters: [{ name: 'n', type: 'int' }] });
  expect(await latest()).toBe(`Prototype at ${main}: int start_here(int n);`);

  await engine('pdf @ ' + main);
  await session.editAnnotation({ kind: 'function', address: main, value: 'start_here' });
  await expect(session.editFunction(main, { kind: 'convention', name: 'nosuch' })).rejects.toThrow('Unknown calling convention');
  expect(await latest()).toBe(`Prototype at ${main}: int start_here(int n);`);

  session.setWriteMode(true);
  session.patchFile(mainOffset, '90');
  session.patchFile(mainOffset + 1, '9090');
  expect(await latest()).toBe('3 bytes changed at file offset 0x1115');
  session.replayEdit('undo');
  await engine(`wx cc @ ${main}`);
  expect(await latest()).toBe(`Command: wx cc @ ${main}; 3 bytes changed at file offset 0x1115`);
  await session.runScriptAndRefresh('// add a note\nrz.cmd("CCu scripted @ entry0")', 'js');
  expect(await latest()).toBe('Script: // add a note');
  const log = (await readLog(id))!;
  expect(log.map(({ text }) => text)).toHaveLength(10);
  const bundle = (await readProject(await session.exportProject()))!;
  const { log: exported } = await decodeExtras(bundle, FileBytes.of(bundle.binary!));
  expect(exported).toEqual(log);

  const old = (await listRevisionMeta(id)).find(row => row.change?.startsWith('Function main'))!;
  await session.importProject((await getRevision(old.id))!.rzdb, old.id);
  expect((await listRevisionMeta(id))[0].change).toBe('Restored: Function main renamed to start_here');
});
