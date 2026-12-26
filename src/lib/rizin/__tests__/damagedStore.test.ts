import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { expect, it } from 'vitest';
import { moveRecords } from '../../../../mcp/src/elfCompanion';
import { FileBytes } from '../../../../mcp/src/fileBytes';
import { isTalk, saveTalk, talksOf } from '../../assistant/kept';
import { joined, noteOf, settled, withQuestion, type Talk } from '../../assistant/talk';
import { openTalks, useTalks } from '../../assistant/talks';
import { getCacheStats, listCachedAnalyses, setCachedAnalysis } from '../analysisCache';
import * as store from '../contextStore';
import { exportLibrary } from '../library';
import { filterProjects, originText, placeText } from '../projectInfo';
import { contentsText, fingerprint, formatOf, openedText } from '../../../components/home/projectText';
import { describeRecords } from '../records';
import { removableSpace } from '../storageSpace';

const bytes = (...values: number[]) => Uint8Array.from(values);
const wrong: unknown[] = [undefined, null, '', 'x', -1, NaN, {}, [], [null], bytes(1, 2, 3)];
type Row = Record<string, unknown>;

// each value of a row and of what it holds, one after the other, gone or of another kind.
function* damaged(value: Row, path: string[] = []): Generator<[place: string, value: Row]> {
  for (const [key, old] of Object.entries(value)) {
    const place = [...path, key];
    for (const next of wrong) yield [`${place.join('.')} = ${next instanceof Uint8Array ? 'bytes' : JSON.stringify(next)}`, { ...value, [key]: next }];
    const inner = Array.isArray(old) ? old[0] : old;
    if (inner && typeof inner === 'object' && !ArrayBuffer.isView(inner)) {
      for (const [name, changed] of damaged(inner as Row, place)) yield [name, { ...value, [key]: Array.isArray(old) ? [changed, ...old.slice(1)] : changed }];
    }
  }
}

async function everything(name: string) {
  const db = await openDB(name);
  const rows: Record<string, [string, Row[]]> = {};
  for (const table of db.objectStoreNames) rows[table] = [db.transaction(table).store.keyPath as string, await db.getAll(table)];
  return {
    rows,
    forget: (table: string, key: string) => db.delete(table, key),
    async reset(change?: { table: string; row: Row }) {
      const tx = db.transaction([...db.objectStoreNames], 'readwrite');
      for (const [table, [, all]] of Object.entries(rows)) {
        const target = tx.objectStore(table);
        await target.clear();
        for (const row of all) await target.put(row);
      }
      if (change) await tx.objectStore(change.table).put(change.row);
      await tx.done;
    },
  };
}

const unclear = (error: unknown) => !(error instanceof Error) || /^(TypeError|RangeError|SyntaxError|ReferenceError|DataError|DataCloneError)$/.test(error.name)
  || /undefined|NaN|\[object/.test(error.message);

it('a damaged record of one project leaves the others as they are, and can be removed', async () => {
  const make = async (name: string, first: number) => {
    const made = await store.createContext({
      name, data: bytes(first, 2, 3, 4), rzdb: bytes(9, first), notes: 'n', tags: ['t'], bookmarks: [{ address: 1, name: 'b' }], seek: '0x1',
      origin: { name: 'a.zip', hash: 'a'.repeat(64), size: 3 } as never, target: undefined, changes: ['first', 'second'], debug: { fileName: 'a.debug', identity: {} as never,
        reports: { ixfj: [{ name: 'a.c' }], ixj: [{ file: 'a.c', line: 1, addr: 16 }], isj: [{ name: 'main', vaddr: 16 }] } },
    });
    await store.commitRevision(made.id, bytes(8, first), 'edits', { image: FileBytes.of(bytes(first, 2, 3, 5)), expectedHead: made.currentRevisionId } as never);
    await store.saveCard(made.id, { opened: 1, format: ['ELF'], functions: 2, edits: 1, kinds: bytes(1), levels: bytes(1) });
    await store.listRevisionMeta(made.id);
    return (await store.getContext(made.id))!;
  };
  const broken = await make('broken', 1), good = await make('good', 7);
  await store.setStorageLimits({ autosaves: 20, bytes: null });
  const all = await everything('rzweb-contexts');
  const faults = new Map<string, string[]>();
  for (const [table, [key, rows]] of Object.entries(all.rows)) for (const row of rows) {
    if (![row.id, row.contextId, row.hash].some(id => id === broken.id || id === broken.artifactHash || ['card:', 'log:', 'debug:'].some(kind => id === kind + broken.id) || id === 'limits')) continue;
    for (const [place, change] of damaged(row)) {
      if (place.startsWith(key + ' ')) continue;
      await all.reset({ table, row: change });
      // then the history is read from the states themselves.
      if (table === 'revisions') await all.forget('analysisIndex', broken.id);
      const step = async (name: string, own: boolean, work: () => Promise<unknown>) => {
        try { await work(); } catch (error) {
          if (!own || unclear(error)) {
            const text = `${table} ${name}: ${String(error).slice(0, 110)}`;
            faults.set(text, [...faults.get(text) ?? [], place]);
          }
        }
      };
      await step('list', false, async () => {
        const list = await store.listContexts();
        expect(list.map(({ id }) => id).sort()).toEqual([broken.id, good.id].sort());
        filterProjects(list, 'goo', false);
        for (const entry of list) {
          placeText(entry); originText(entry);
          expect(typeof entry.name).toBe('string');
        }
      });
      await step('cards', false, async () => {
        for (const project of await store.listContexts()) {
          const card = (await store.readCards()).get(project.id);
          formatOf(project, card); contentsText(card); fingerprint(card); if (card?.opened) openedText(card.opened);
        }
      });
      await step('edits', false, async () => {
        await store.updateContext(broken.id, { pinned: false });
        await store.toggleBookmark(broken.id, 16, 'b');
        await store.saveMarks(broken.id, { notes: { text: 'new', seen: (await store.getContext(broken.id))!.notes ?? '' } });
        await store.saveMarks(broken.id, { searches: [{ name: 's', query: null }] });
        await store.rememberSeek(broken.id, '0x2');
      });
      await step('report', false, () => store.storageReport());
      await step('space', false, () => removableSpace(100));
      await step('good', false, async () => {
        const revision = await store.getRevision(good.currentRevisionId!);
        expect([...revision!.rzdb]).toEqual([8, 7]);
        expect((await store.listRevisionMeta(good.id)).length).toBe(2);
      });
      await step('new', false, async () => {
        const made = await store.createContext({ name: 'new', data: bytes(5, 5), rzdb: bytes(1) });
        await store.deleteContext(made.id);
      });
      await step('history', true, () => store.listRevisionMeta(broken.id));
      await step('read', true, () => store.getRevision(broken.currentRevisionId!));
      await step('workspace', false, async () => {
        const { debug, log } = await store.readWorkspace(broken.id);
        for (const { at, text } of log ?? []) { new Date(at).toISOString(); text.trim(); }
        for (const name of ['ixfj', 'ixj', 'isj'] as const) for (const row of describeRecords(debug?.reports[name] ?? [], name, [], 100, false)) void row;
        if (debug) for (const rows of Object.values(debug.reports)) moveRecords(rows, '0x1000', '0x2000');
      });
      await step('limits', false, async () => {
        const { autosaves, bytes: most } = await store.getStorageLimits();
        expect(autosaves >= 1 && autosaves <= 100 && (most === null || most >= 2 ** 20)).toBe(true);
      });
      await step('export', true, async () => {
        const { skipped } = await exportLibrary(await store.listContexts());
        for (const { reason } of skipped) if (unclear(new Error(reason)) || /is not a|cannot read|not iterable/i.test(reason)) throw new TypeError(reason);
      });
      await step('fork', true, () => store.forkContext(broken.id));
      await step('commit', true, () => store.commitRevision(broken.id, bytes(3), 'edits', { changes: ['more'] }));
      await step('delete', false, async () => {
        await store.deleteContext(broken.id);
        expect((await store.listContexts()).some(({ id }) => id === broken.id)).toBe(false);
      });
      await step('good after', false, async () => {
        const revision = await store.getRevision(good.currentRevisionId!);
        expect([...revision!.image!.whole()]).toEqual([7, 2, 3, 5]);
      });
    }
  }
  expect([...faults].map(([text, places]) => `${text}   <- ${places.length}: ${places.slice(0, 12).join(', ')}`)).toEqual([]);
}, 120_000);

it('a damaged list of edits keeps its other lines, and the next edit is saved', async () => {
  const { id, currentRevisionId } = await store.createContext({ name: 'a', data: bytes(1), rzdb: bytes(2), changes: ['one', 'two'] });
  const db = await openDB('rzweb-contexts');
  const { entries } = await db.get('analysisIndex', 'log:' + id);
  await db.put('analysisIndex', { contextId: 'log:' + id, entries: [{ at: 'x', text: 'one' }, entries[1]] });
  await store.commitRevision(id, bytes(3), 'edits', { changes: ['three'], expectedHead: currentRevisionId } as never);
  expect((await store.readLog(id))!.map(({ text }) => text)).toEqual(['Some lines of this list were damaged and are left out', 'two', 'three']);
});

it('says what is lost of a damaged project', async () => {
  const { id } = await store.createContext({ name: 'a', data: bytes(1), rzdb: bytes(2), tags: ['t'] });
  const db = await openDB('rzweb-contexts');
  await db.put('contexts', { ...await db.get('contexts', id), name: {}, tags: 'x', searches: 1 });
  expect(await store.getContext(id)).toMatchObject({
    name: 'Damaged project', tags: undefined, job: 'failed', jobDetail: "The browser's record of this project is damaged, this is lost: name, tags, searches.",
  });
});

it('a damaged entry of the old cache does not hide the others', async () => {
  const entry = (hash: string) => ({
    hash, fileName: hash, fileSize: 2, timestamp: 5, analysisDepth: 2, dataSize: 3, binaryData: bytes(1, 2),
    data: { functions: [1], strings: [], imports: [], exports: [], sections: [], info: null },
  });
  await setCachedAnalysis(entry('bad'));
  await setCachedAnalysis(entry('good'));
  const all = await everything('rzweb-analysis-cache');
  const row = all.rows.analyses[1].find(({ hash }) => hash === 'bad')!;
  for (const [place, change] of damaged(row)) {
    if (place.startsWith('hash ')) continue;
    await all.reset({ table: 'analyses', row: change });
    const { entries, totalBytes, unavailable } = await getCacheStats();
    expect([place, entries.length, unavailable, Number.isFinite(totalBytes), entries.every(({ fileName }) => typeof fileName === 'string')]).toEqual([place, 2, undefined, true, true]);
    expect((await listCachedAnalyses()).some(({ hash }) => hash === 'good'), place).toBe(true);
  }
});

it('a damaged conversation is left out and named, the others stay', async () => {
  const setup = { provider: 'other', address: 'http://localhost/v1', key: '', model: { id: 'm', name: 'm' } } as never;
  const talk = (id: string): Talk => {
    const made = withQuestion({ id, began: 1, system: 's', tools: [{ name: 't', description: 'd', inputSchema: {} }], questions: [] }, 'why', setup);
    return { ...made, questions: [{
      ...made.questions[0], turns: [{ role: 'assistant', text: 'so', calls: [{ id: '1', name: 't', text: '{}', args: {} }] }, { role: 'results', results: [{ id: '1', name: 't', text: 'r' }] }],
      steps: [{ state: 'done', change: { text: 'c' } }], end: 'done',
    }] };
  };
  await saveTalk('p0', talk('bad'));
  await saveTalk('p0', talk('good'));
  const all = await everything('rzweb-assistant');
  const row = all.rows.talks[1].find(({ id }) => id === 'bad')!;
  let left = 0, turn = 0;
  for (const [place, change] of damaged(row)) {
    if (/^(id|project) /.test(place)) continue;
    await all.reset({ table: 'talks', row: change });
    useTalks.setState({ p0: undefined });
    await openTalks('p0', false);
    const { list, error } = useTalks.getState().p0!;
    expect(list!.some(({ id }) => id === 'good'), place).toBe(true);
    expect(error, place).toBe(list!.length === 2 ? undefined : "1 earlier conversation could not be read. The browser's record is damaged.");
    if (list!.length === 1) left++;
    for (const kept of list!) { noteOf(joined(kept, settled(kept))); expect(isTalk(kept)).toBe(true); }
    await saveTalk('p0', talk('bad'));
    expect((await talksOf('p0')).every(isTalk), `${place} ${turn++}`).toBe(true);
  }
  expect(left).toBeGreaterThan(100);
});
