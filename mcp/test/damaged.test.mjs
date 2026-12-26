import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { FileBytes } from '../dist/fileBytes.js';
import { DiskContextStore } from '../dist/store.js';
import { ToolError } from '../dist/toolError.js';
import { workspace } from './client.mjs';

const wrong = [undefined, null, '', 'x', -1, {}, [], [null]];

// each value of a record, one after the other, gone or of another kind.
function* damaged(value, path = []) {
  for (const [key, old] of Object.entries(value)) {
    const place = [...path, key];
    for (const next of wrong) yield [`${place.join('.')} = ${JSON.stringify(next)}`, { ...value, [key]: next }];
    const inner = Array.isArray(old) ? old[0] : old;
    if (inner && typeof inner === 'object')
      for (const [name, changed] of damaged(inner, place)) yield [name, { ...value, [key]: Array.isArray(old) ? [changed, ...old.slice(1)] : changed }];
  }
}

async function filesIn(folder) {
  const names = (await readdir(folder, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile());
  return new Map(await Promise.all(names.map(async entry => [join(entry.parentPath, entry.name), await readFile(join(entry.parentPath, entry.name))])));
}

test('a damaged file of one project leaves the others as they are, and the project can be removed', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'rzweb-damaged-'));
  try {
    const first = new DiskContextStore(folder);
    const make = async (name, byte) => {
      const { id, currentRevisionId } = await first.createContext({
        name, data: Uint8Array.of(byte, 2, 3), rzdb: Uint8Array.of(9, byte), notes: 'n', tags: ['t'], origin: { name: 'a.zip', kind: 'archive' },
      });
      await first.updateExtras(id, () => ({ bookmarks: [{ address: 1, name: 'b' }] }));
      await first.commitRevision(id, Uint8Array.of(8, byte), 'edits', 1, undefined,
        { changes: ['one', 'two'], expectedHead: currentRevisionId, working: { image: FileBytes.of(Uint8Array.of(byte, 2, 4)) } });
      return first.get(id);
    };
    const broken = await make('broken', 1), good = await make('good', 7);
    const files = await filesIn(folder);
    const reset = async () => {
      for (const name of (await filesIn(folder)).keys()) if (!files.has(name)) await rm(name);
      for (const [name, data] of files) await writeFile(name, data).catch(async () => {
        await mkdir(join(name, '..'), { recursive: true });
        await writeFile(name, data);
      });
    };
    const faults = new Map();
    let seen = 0;
    for (const [name, data] of files) {
      if (![broken.id, broken.artifactHash].some(id => name.includes(id))) continue;
      const cases = [['cut', data.subarray(0, data.length >> 1)], ['empty', Buffer.alloc(0)], ['bytes', Buffer.from([255, 0, 254, 1])], ['null', Buffer.from('null')]];
      if (/\.(json|log)$/.test(name)) for (const [place, value] of damaged(JSON.parse(data))) {
        if (!/^(id|hash) /.test(place)) cases.push([place, Buffer.from(JSON.stringify(Array.isArray(JSON.parse(data)) ? Object.values(value) : value))]);
      }
      for (const [place, bytes] of cases) {
        await reset();
        await writeFile(name, bytes);
        seen++;
        const store = new DiskContextStore(folder);
        const kind = name.slice(folder.length + 1).split('/')[0] + name.slice(name.lastIndexOf('.')).slice(0, 7);
        const step = async (what, own, work) => {
          try { await work(); } catch (error) {
            const clear = error instanceof ToolError || error.constructor === Error && !/undefined|NaN|\[object/.test(error.message);
            if (own && clear) return;
            const text = `${kind} ${what}: ${String(error).split('\n')[0].slice(0, 110)}`;
            faults.set(text, [...faults.get(text) ?? [], place]);
          }
        };
        await step('list', false, async () => {
          const { contexts, unreadable } = await store.list();
          assert.equal(contexts.length + unreadable.length, 2);
          assert.ok(contexts.some(({ id }) => id === good.id));
          for (const entry of contexts) { entry.name.trim(); new Date(entry.updatedAt).toISOString(); }
        });
        await step('usage', false, async () => {
          const { total, projects } = await store.usage();
          assert.ok(Number.isFinite(total) && projects.some(row => row.context_id === good.id));
        });
        await step('good', false, async () => assert.deepEqual([...await store.getCurrentRzdb(good.id)], [8, 7]));
        await step('again', false, async () => {
          const made = await store.createContext({ name: 'again', data: Uint8Array.of(1, 2, 3), rzdb: Uint8Array.of(1) });
          assert.deepEqual([...(await store.getArtifact(made.artifactHash)).data.whole()], [1, 2, 3]);
          await store.delete(made.id);
        });
        await step('new', false, async () => {
          const made = await store.createContext({ name: 'new', data: Uint8Array.of(5, 5), rzdb: Uint8Array.of(1) });
          await store.delete(made.id);
        });
        await step('open', true, async () => {
          const ctx = await store.get(broken.id);
          const original = await store.getArtifact(ctx.artifactHash);
          await store.getHead(ctx);
          if (original) await store.readExtras(ctx.id, original.data);
        });
        await step('log', true, async () => { for (const { at, text } of await store.getLog(broken.id)) { new Date(at).toISOString(); text.trim(); } });
        await step('history', true, () => store.listRevisions(broken.id));
        await step('update', true, () => store.update(broken.id, { notes: 'm' }));
        await step('fork', true, async () => {
          const made = await store.fork(broken.id);
          if (made) await store.delete(made.id);
        });
        await step('restore', true, () => store.restoreRevision(broken.id, broken.currentRevisionId));
        await step('commit', true, () => store.commitRevision(broken.id, Uint8Array.of(3), 'edits', 1, undefined, { changes: ['three'] }));
        await step('delete', false, async () => {
          await store.delete(broken.id);
          const { contexts, unreadable } = await store.list();
          assert.deepEqual([contexts.some(({ id }) => id === broken.id), unreadable], [false, []]);
          assert.deepEqual((await readdir(join(folder, 'artifacts'))).sort(), [good.artifactHash, good.artifactHash + '.json']);
        });
        await step('good after', false, async () => {
          const ctx = await store.get(good.id);
          assert.deepEqual([...(await store.getArtifact(ctx.artifactHash)).data.whole()], [7, 2, 3]);
          assert.deepEqual([...await store.getCurrentRzdb(good.id)], [8, 7]);
        });
      }
    }
    assert.ok(seen > 300, String(seen));
    assert.deepEqual([...faults].map(([text, places]) => `${text}   <- ${places.length}: ${places.slice(0, 8).join(', ')}`), []);
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('a project with a damaged record is listed and can be deleted by the name of that record', async t => {
  const { root, store, call } = await workspace(t, true);
  const { id } = await store.createContext({ name: 'a', data: Uint8Array.of(1), rzdb: Uint8Array.of(2) });
  const name = id + '.json';
  await writeFile(join(root, 'contexts', name), '{"id":');
  assert.deepEqual((await call('context_list', {})).unreadable, [name]);
  const error = await call('context_get', { context_id: id }, true);
  assert.equal(error.code, 'damaged-project');
  assert.ok(error.message.includes(`context_delete takes "${name}" as its name`), error.message);
  assert.equal((await call('context_delete', { context_id: id, name: 'a' }, true)).code, 'damaged-project');
  assert.deepEqual(await call('context_delete', { context_id: id, name }), { deleted: id });
  assert.equal((await call('context_list', {})).unreadable, undefined);
  assert.deepEqual(await readdir(join(root, 'artifacts')), []);
});

test('a report of the comparison with native rizin that cannot be used is no failure of the server', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'rzweb-report-'));
  const { RZWEB_INVENTORY: before = '' } = process.env;
  t.after(async () => {
    process.env.RZWEB_INVENTORY = before;
    await rm(folder, { recursive: true, force: true });
  });
  const { call } = await workspace(t);
  for (const [name, text] of Object.entries({ 'missing.json': undefined, 'cut.json': '{"schema":1', 'null.json': 'null', 'other.json': '{"schema":1,"build":"x"}' })) {
    if (text !== undefined) await writeFile(join(folder, name), text);
    process.env.RZWEB_INVENTORY = join(folder, name);
    const { code, message } = await call('runtime_inventory', {}, true);
    assert.deepEqual([code, message.includes('of another build')], ['unavailable', true], name);
    assert.ok(!message.includes(folder), message);
  }
});
