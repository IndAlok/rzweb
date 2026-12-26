// the key of an account and what its folder looks like on the disk.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, stat, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { keyText, newKey, readKey } from '../dist/host/accountKey.js';
import { SealedFile } from '../dist/host/sealed.js';
import { AccountFiles, accountOf, folderSize, SealedStore } from '../dist/host/space.js';

const MiB = 2 ** 20;
async function space(t, limits) {
  const folder = await mkdtemp(join(tmpdir(), 'rzweb-space-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return { folder, ...accountOf(randomBytes(32)), limit: 8 * MiB, fileLimit: 4 * MiB, reserve: 0, ...limits };
}
async function everyFile(folder) {
  const rows = await readdir(folder, { withFileTypes: true, recursive: true });
  return rows.filter(row => row.isFile()).map(row => join(row.parentPath, row.name));
}
const code = code => error => { assert.equal(error.code, code, error.message); return true; };

test('a key carries 256 random bits and shows a typing mistake', () => {
  assert.equal(keyText(new Uint8Array(32)), 'rzw_' + 'a'.repeat(51) + keyText(new Uint8Array(32)).slice(55));
  const keys = Array.from({ length: 50 }, newKey);
  assert.equal(new Set(keys).size, 50);
  for (const key of keys) {
    assert.match(key, /^rzw_[a-z2-7]{56}$/);
    const secret = readKey(key);
    assert.equal(keyText(secret), key);
    const end = parseInt(createHash('sha256').update('rzweb key').update(secret).digest('hex').slice(0, 6), 16);
    assert.equal([...key.slice(-4)].reduce((sum, letter) => sum * 32 + 'abcdefghijklmnopqrstuvwxyz234567'.indexOf(letter), 0), end % 2 ** 20);
    const at = 4 + Math.floor(Math.random() * 56);
    assert.equal(readKey(key.slice(0, at) + (key[at] === 'a' ? 'b' : 'a') + key.slice(at + 1)), null);
  }
  for (const wrong of ['', 'rzw_', keys[0].slice(0, -1), keys[0] + 'a', keys[0].toUpperCase(), ' ' + keys[0]]) assert.equal(readKey(wrong), null);
});

test('the folder of a key does not lead back to it', () => {
  const secret = randomBytes(32);
  const { id, key } = accountOf(secret);
  assert.match(id, /^[0-9a-f]{32}$/);
  assert.equal(key.length, 32);
  for (const part of [secret, key]) assert.ok(!part.toString('hex').includes(id.slice(0, 8)));
  assert.deepEqual(accountOf(secret), { id, key });
  assert.notEqual(accountOf(randomBytes(32)).id, id);
});

test('files come back whole at every size around a block', async t => {
  const room = await space(t);
  const files = new AccountFiles(room);
  for (const size of [0, 1, 65535, 65536, 65537, 131072, 1048575, 1048577 + 65536 * 3]) {
    const data = randomBytes(size);
    async function* pieces() { for (let at = 0; at < size;) { const next = at + 1 + Math.floor(Math.random() * 90000); yield data.subarray(at, next); at = next; } }
    await files.put('sample ' + size, size, pieces());
    const file = await files.read('sample ' + size);
    assert.equal(file.size, size);
    assert.ok(data.equals(file.bytes()));
    if (size > 70000) assert.ok(data.subarray(65530, 65550).equals(file.bytes(65530, 65550)));
    file.close();
  }
  assert.equal((await files.list()).files.length, 8);
});

test('nothing readable lies on the disk, neither content nor names', async t => {
  const room = await space(t);
  const files = new AccountFiles(room);
  const secret = Buffer.from('the only copy of a very secret program '.repeat(4000));
  await files.put('payroll-2026.exe', secret.length, [secret]);
  const store = new SealedStore(room);
  await store.importFile(await files.target('payroll-2026.exe'), { offset: 0, size: secret.length }, async () => {}, data =>
    store.createContext({ name: 'payroll-2026.exe', data, notes: 'ask the bookkeeper', rzdb: secret.subarray(0, 5000) }));
  const names = await everyFile(room.folder);
  assert.ok(names.length > 4);
  const hash = createHash('sha256').update(secret).digest('hex');
  for (const name of names) {
    const text = name + (await readFile(name)).toString('latin1');
    for (const word of ['secret', 'payroll', 'bookkeeper', hash]) assert.ok(!text.includes(word), word + ' in ' + name);
  }
});

test('a changed, cut or swapped file is refused', async t => {
  const room = await space(t);
  const files = new AccountFiles(room);
  await files.put('a', 200000, [randomBytes(200000)]);
  await files.put('b', 200000, [randomBytes(200000)]);
  const [a, b] = [await files.target('a'), await files.target('b')];
  const [good, other] = [await readFile(a), await readFile(b)];
  const damaged = async bytes => {
    await writeFile(a, bytes);
    assert.throws(() => { const file = new SealedFile(a, room.key); try { file.bytes(); } finally { file.close(); } }, code('damaged-project'));
  };
  for (const at of [0, 32, 34, 40, 200, 70000, good.length - 1]) {
    const bytes = Buffer.from(good);
    bytes[at] ^= 1;
    await damaged(bytes);
  }
  for (const size of [0, 10, 33, 50, 60, good.length - 1, good.length - (200000 % 65536) - 16]) await damaged(good.subarray(0, size));
  await damaged(Buffer.concat([good, Buffer.alloc(1)]));
  await damaged(Buffer.concat([good.subarray(0, 100), other.subarray(100)]));
  // two blocks of the same file changed places.
  const [start, block] = [32 + 2 + 1 + 16, 65536 + 16];
  await damaged(Buffer.concat([good.subarray(0, start), good.subarray(start + block, start + 2 * block), good.subarray(start, start + block), good.subarray(start + 2 * block)]));
  await writeFile(a, good);
  assert.throws(() => new SealedFile(a, randomBytes(32)), code('damaged-project'));
  assert.equal((await files.about('a')).size, 200000);
});

test('names never leave the folder', async t => {
  const room = await space(t);
  const files = new AccountFiles(room);
  for (const name of ['../a', '/etc/passwd', 'a/b', 'C:\\a', '..\\a']) await assert.rejects(files.put(name, 1, [Buffer.of(1)]), code('invalid-path'));
  for (const name of ['', '.', '..', ' ', '\0']) await assert.rejects(files.put(name, 1, [Buffer.of(1)]), code('invalid-name'));
  for (const name of ['%2e%2e%2fa', 'a:b', 'CON', '..a', '🙂', 'x'.repeat(255)]) assert.equal(await files.put(name, 1, [Buffer.of(1)]), name);
  assert.equal(await files.put('gpj.\u202eexe', 1, [Buffer.of(1)]), 'gpj.exe');
  assert.ok((await everyFile(room.folder)).every(name => /^[0-9a-f]{40}$/.test(name.slice(room.folder.length + '/files/'.length))));
  await assert.rejects(files.read('missing'), code('file-unavailable'));
  await assert.rejects(files.remove('missing'), code('file-unavailable'));
});

test('an account cannot hold more than its share', async t => {
  const room = await space(t);
  const files = new AccountFiles(room);
  await assert.rejects(files.put('big', 4 * MiB + 1, []), code('too-large'));
  await files.put('one', 4 * MiB - 1000, [new Uint8Array(4 * MiB - 1000)]);
  await files.put('two', 3 * MiB, [new Uint8Array(3 * MiB)]);
  const before = await everyFile(room.folder);
  await assert.rejects(files.put('three', 2 * MiB, [new Uint8Array(2 * MiB)]), error => {
    assert.match(error.message, /This account uses 7\.\d MiB of 8\.0 MiB\. Delete files or projects first\./);
    return code('storage-full')(error);
  });
  assert.deepEqual(await everyFile(room.folder), before, 'nothing was deleted and nothing was left behind');
  // the same name again only needs the difference.
  await files.put('two', 3 * MiB + 1000, [new Uint8Array(3 * MiB + 1000)]);
  await files.remove('one');
  await files.put('three', 2 * MiB, [new Uint8Array(2 * MiB)]);
});

test('writers at the same time cannot pass the limit together', async t => {
  const room = await space(t);
  const files = new AccountFiles(room);
  const store = new SealedStore(room);
  const size = 3 * MiB;
  const done = await Promise.allSettled([1, 2, 3, 4, 5].map(i => i % 2 ? files.put('file ' + i, size, [randomBytes(size)])
    : store.createContext({ name: 'project ' + i, data: randomBytes(size) })));
  assert.ok(done.some(row => row.status === 'rejected'));
  assert.ok(await folderSize(room.folder) <= room.limit);
  for (const row of done) if (row.status === 'rejected') assert.equal(row.reason.code, 'storage-full');
});

test('a full disk refuses new files and deletes nothing', async t => {
  const room = await space(t);
  await new AccountFiles(room).put('kept', 1000, [randomBytes(1000)]);
  const full = new AccountFiles({ ...room, reserve: 2 ** 60 });
  await assert.rejects(full.put('new', 1000, [randomBytes(1000)]), error => {
    assert.match(error.message, /disk of the server is full.*nothing was deleted/);
    return code('storage-full')(error);
  });
  assert.deepEqual((await full.list()).files.map(row => row.name), ['kept']);
});

test('an upload and the project made of it count once', async t => {
  const room = await space(t);
  const files = new AccountFiles(room);
  const store = new SealedStore(room);
  const data = randomBytes(3 * MiB);
  await files.put('program', data.length, [data]);
  const add = (offset = 0, size = data.length) => files.target('program').then(place => store.importFile(place, { offset, size }, async () => {}, (bytes, hash) => {
    assert.equal(hash, createHash('sha256').update(data.subarray(offset, offset + size)).digest('hex'));
    return store.createContext({ name: 'program', data: bytes });
  }));
  const project = await add();
  assert.ok(await folderSize(room.folder) < 3.1 * MiB);
  await files.remove('program');
  const { data: kept } = await store.getArtifact(project.artifactHash);
  assert.ok(data.equals(kept.whole()));
  await files.put('program', data.length, [data]);
  await store.delete(project.id);
  assert.equal((await files.list()).files[0].size, data.length);
  // a member of an archive is a file of its own.
  const member = await add(1000, 50000);
  assert.equal(member.fileSize, 50000);
  assert.ok((await stat(await files.target('program'))).nlink === 1);
});

test('an account with room for it gets a file above 100 mib back', async t => {
  const size = 101 * MiB;
  const room = await space(t, { limit: 3 * size, fileLimit: size });
  const files = new AccountFiles(room);
  const data = Buffer.alloc(size, 'firmware');
  await files.put('disk.img', size, [data]);
  const { place } = await files.open('disk.img');
  const store = new SealedStore(room);
  const { artifactHash } = await store.importFile(place, { offset: 0, size }, async () => {}, bytes => store.createContext({ name: 'disk.img', data: bytes }));
  assert.ok(data.equals((await store.getArtifact(artifactHash)).data.whole()));
});

test('saved states are packed, and the oldest automatic ones go before the account is full', async t => {
  const room = await space(t, { limit: 12 * MiB });
  const store = new SealedStore(room);
  const { id } = await store.createContext({ name: 'program', data: randomBytes(100_000) });
  const save = (state, reason) => store.commitRevision(id, state, reason);
  // text that repeats itself, as much as a program of a megabyte makes.
  const long = Buffer.from(Array.from({ length: 200_000 }, (_, at) => `0x${(at * 16).toString(16)}={"type":"code","size":${at % 97}}\n`).join(''));
  assert.ok(long.length > 6 * MiB);
  const first = await save(long, 'manual');
  for (let at = 0; at < 5; at++) await save(Buffer.concat([long, Buffer.from('save ' + at)]), 'edits');
  assert.ok(long.equals((await store.getRevision(id, first.id)).rzdb));
  assert.ok(await folderSize(room.folder) < 6 * MiB);
  // what cannot be packed fills half of the account at most.
  let last;
  for (let at = 0; at < 14; at++) last = await save(randomBytes(MiB), 'edits');
  assert.ok(await folderSize(room.folder) < 8 * MiB);
  const kept = (await store.listRevisions(id)).map(row => row.id);
  assert.ok(kept.includes(first.id) && kept.includes(last.id));
  assert.equal((await store.get(id)).currentRevisionId, last.id);
});

test('a save that ends in the middle leaves the old file', async t => {
  const room = await space(t);
  const files = new AccountFiles(room);
  const old = randomBytes(1000);
  await files.put('notes', old.length, [old]);
  async function* broken() { yield randomBytes(100000); throw new Error('the connection ended'); }
  await assert.rejects(files.put('notes', 300000, broken()), /connection ended/);
  for (const size of [100000, 300001]) await assert.rejects(files.put('notes', 300000, [randomBytes(size)]), /another size/);
  const kept = await files.read('notes');
  assert.ok(old.equals(kept.bytes()));
  // windows deletes no folder with an open file.
  kept.close();
  assert.equal((await everyFile(room.folder)).length, 1);
  // what a kill leaves is no file.
  await writeFile(await files.target('notes') + '.1234.tmp', 'x');
  assert.equal((await files.list()).files.length, 1);
  await truncate(await files.target('notes'), 20);
  assert.deepEqual(await files.list(), { files: [], damaged: 1 });
  await files.remove('notes');
});

test('a file that arrives while its account is deleted does not bring it back', async t => {
  const room = await space(t);
  const files = new AccountFiles(room);
  async function* late() {
    yield randomBytes(100000);
    await rm(room.folder, { recursive: true, force: true, maxRetries: 5 });
    yield randomBytes(100000);
  }
  for (const content of [late(), [randomBytes(200000)]]) {
    await assert.rejects(files.put('late', 200000, content), code('not-found'));
    await assert.rejects(stat(room.folder), { code: 'ENOENT' });
  }
});
