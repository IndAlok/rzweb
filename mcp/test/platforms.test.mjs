import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { hostname, tmpdir, uptime } from 'node:os';
import { join, win32 } from 'node:path';
import { mock, test } from 'node:test';
import { holds } from '../dist/fileScope.js';
import { withLibraryLock } from '../dist/libraryLock.js';
import { checkFileName, move } from '../dist/move.js';
import { DiskContextStore } from '../dist/store.js';

const { platform } = process;
const as = name => Object.defineProperty(process, 'platform', { value: name });
const failure = code => Object.assign(new Error(code), { code });

async function folder(run) {
  const directory = await fs.mkdtemp(join(tmpdir(), 'rzweb-platform-'));
  try {
    await run(directory);
  } finally {
    mock.restoreAll();
    as(platform);
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5 });
  }
}

// a virus scanner holds a new file for a moment. every name that fits is held for the first moves.
function scanner(pattern, moves, code = 'EPERM') {
  const { rename } = fs;
  const refused = [];
  mock.method(fs, 'rename', async (from, to) => {
    if (pattern.test(to) && refused.length < moves) {
      refused.push(to);
      throw failure(code);
    }
    return rename(from, to);
  });
  return refused;
}

test('windows moves a file as soon as nothing holds it, other systems say at once that they may not', () => folder(async directory => {
  const [from, to] = [join(directory, 'new'), join(directory, 'old')];
  for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
    await fs.writeFile(from, code);
    scanner(/old$/, 3, code);
    as('linux');
    await assert.rejects(move(from, to), { code });
    as('win32');
    await move(from, to);
    assert.equal(await fs.readFile(to, 'utf8'), code);
    mock.restoreAll();
  }
  await fs.writeFile(from, 'kept');
  scanner(/old$/, Infinity);
  await assert.rejects(move(from, to, 100), { code: 'EPERM' });
  await assert.rejects(move(join(directory, 'nothing'), join(directory, 'nowhere'), 60000), { code: 'ENOENT' });
}));

test('a scanner in the library does not lose a write and does not leave it locked', () => folder(async directory => {
  as('win32');
  const refused = scanner(/\.write-lock\.[0-9a-f-]+\.released$|contexts.*\.json$|\.rzdb$/, 12);
  const store = new DiskContextStore(directory);
  const { id } = await store.createContext({ name: 'held', data: Uint8Array.of(1, 2), rzdb: Uint8Array.of(3) });
  await store.commitRevision(id, Uint8Array.of(4), 'edits');
  assert.equal(refused.length, 12);
  mock.restoreAll();
  assert.deepEqual(await store.getCurrentRzdb(id), Uint8Array.of(4));
  assert.deepEqual((await fs.readdir(directory)).filter(name => name.startsWith('.write-lock')), []);
}));

test('a lock and a job from before the computer was started again belong to nobody', () => folder(async directory => {
  // this process stands for the one that has the number now.
  const owner = { pid: process.ppid, host: hostname(), uptime: uptime() + 1000 };
  const lock = join(directory, '.write-lock');
  await fs.mkdir(lock);
  await fs.writeFile(join(lock, 'owner.json'), JSON.stringify({ ...owner, token: '00000000-0000-4000-8000-000000000000' }));
  assert.equal(await withLibraryLock(directory, async () => 'written', 2000), 'written');

  const store = new DiskContextStore(directory);
  const { id } = await store.createContext({ name: 'job', data: Uint8Array.of(1), rzdb: Uint8Array.of(2) });
  const file = join(directory, 'contexts', id + '.json');
  const saved = JSON.parse(await fs.readFile(file, 'utf8'));
  for (const [change, job] of [[{}, 'interrupted'], [{ uptime: uptime() - 10 }, 'analyzing'], [{ uptime: undefined }, 'analyzing']]) {
    await fs.writeFile(file, JSON.stringify({ ...saved, job: 'analyzing', jobOwner: { ...owner, ...change } }));
    assert.equal((await store.list()).contexts[0].job, job);
  }
}));

test('the copy of an import that never ended is removed after a day', () => folder(async directory => {
  const store = new DiskContextStore(directory);
  await store.init();
  const copy = (age, id) => {
    const file = join(directory, 'artifacts', `${id.repeat(8)}-0000-4000-8000-000000000000.${process.ppid}..${hostname()}.import`);
    const at = Date.now() / 1000 - age;
    return fs.writeFile(file, 'part').then(() => fs.utimes(file, at, at));
  };
  await copy(60, 'a');
  await copy(2 * 86400, 'b');
  const large = join(directory, 'large');
  await fs.writeFile(large, '');
  await fs.truncate(large, 100 * 2 ** 20 + 1);
  await store.importFile(large, { offset: 0, size: 100 * 2 ** 20 + 1 }, async () => {}, async () => {});
  assert.deepEqual((await fs.readdir(join(directory, 'artifacts'))).map(name => name[0]), ['a']);
}));

test('a permitted folder is compared the way windows does it', () => {
  const held = (folder, file) => holds(folder, file, win32);
  assert.ok(held('C:\\Files', 'c:\\files\\sub\\a.exe'));
  assert.ok(held('C:\\Files', 'C:\\Files\\..a.exe'));
  assert.ok(held('\\\\server\\share\\in', '\\\\SERVER\\share\\in\\a.exe'));
  for (const file of ['C:\\Files2\\a.exe', 'C:\\a.exe', 'D:\\Files\\a.exe', '\\\\server\\share\\a.exe', 'C:\\Files\\..\\a.exe'])
    assert.ok(!held('C:\\Files', file), file);
});

test('a name that windows would refuse or hide in another file is explained', () => {
  for (const name of ['a:b.rzwebprj', 'what?.csv', 'a|b.json', 'nul', 'Con.rzdb', 'lpt1.txt', 'end.', 'end ', 'tab\t.bin']) {
    assert.throws(() => checkFileName(name, 'win32'), { code: 'invalid-path' }, name);
    checkFileName(name, 'linux');
  }
  for (const name of ['console.rzdb', 'com10.txt', 'a b.c.d', '.hidden', 'größe.bin', 'lpt.txt']) checkFileName(name, 'win32');
});
