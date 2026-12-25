import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { withLibraryLock } from '../dist/libraryLock.js';
import { DiskContextStore } from '../dist/store.js';

const execute = promisify(execFile);
const storeModule = new URL('../dist/store.js', import.meta.url).href;
const lockModule = new URL('../dist/libraryLock.js', import.meta.url).href;
const child = (source, ...args) =>
  execute(process.execPath, ['--input-type=module', '-e', source, ...args], { timeout: 60000 });

test('separate local clients cannot both commit on the same project head', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'rzweb-disk-cas-'));
  try {
    const store = new DiskContextStore(directory);
    const context = await store.createContext({ name: 'cas', data: Uint8Array.of(1, 2), rzdb: Uint8Array.of(3) });
    const edit = 'import {DiskContextStore} from ' + JSON.stringify(storeModule) + ';' +
      'const [,root,id,head,value] = process.argv;' +
      'try { const row = await new DiskContextStore(root).commitRevision(id,Uint8Array.of(Number(value)),' +
      '"edits",undefined,undefined,{expectedHead:head}); console.log("saved " + row.id); }' +
      'catch (error) { if (!error.message.includes("changed")) throw error; console.log("conflict"); }';
    const outcomes = await Promise.all([child(edit, directory, context.id, context.currentRevisionId, '4'),
      child(edit, directory, context.id, context.currentRevisionId, '5')]);
    const values = outcomes.map(result => result.stdout.trim());
    assert.equal(values.filter(value => value === 'conflict').length, 1);
    const head = (await store.get(context.id)).currentRevisionId;
    assert.ok(values.includes('saved ' + head));
    assert.equal((await store.listRevisions(context.id)).length, 2);
    assert.ok([4, 5].includes((await store.getCurrentRzdb(context.id))[0]));
    assert.ok(!(await readdir(directory)).some(name => name.startsWith('.write-lock')));
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('a save waits until the other process has left the library', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'rzweb-disk-wait-'));
  try {
    const store = new DiskContextStore(directory);
    const { id } = await store.createContext({ name: 'wait', data: Uint8Array.of(1, 2), rzdb: Uint8Array.of(3) });
    const save = 'import {DiskContextStore} from ' + JSON.stringify(storeModule) + ';' +
      'const store = new DiskContextStore(process.argv[1]); await store.get(process.argv[2]); console.log("ready");' +
      'await store.commitRevision(process.argv[2],Uint8Array.of(4),"edits");';
    let saved;
    await withLibraryLock(directory, async () => {
      saved = child(save, directory, id);
      await once(saved.child.stdout, 'data');
      await delay(500);
      assert.equal((await store.listRevisions(id)).length, 1);
    });
    await saved;
    assert.equal((await store.listRevisions(id)).length, 2);
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('a process that exits while holding a lock leaves a recoverable library', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'rzweb-disk-reclaim-'));
  try {
    const crash = 'import {withLibraryLock} from ' + JSON.stringify(lockModule) + ';' +
      'await withLibraryLock(process.argv[1], async () => process.exit(0));';
    await child(crash, directory);
    assert.ok((await readdir(directory)).includes('.write-lock'));
    const write = 'import {DiskContextStore} from ' + JSON.stringify(storeModule) + ';' +
      'const store = new DiskContextStore(process.argv[1]);' +
      'await store.createContext({name:process.argv[2],data:Uint8Array.of(1,2),rzdb:Uint8Array.of(6)});';
    await Promise.all([child(write, directory, 'first'), child(write, directory, 'second')]);
    assert.equal((await new DiskContextStore(directory).list()).contexts.length, 2);
    assert.ok(!(await readdir(directory)).some(name => name.startsWith('.write-lock')));
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 5 });
  }
});
