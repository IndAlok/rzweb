// what the local library keeps, moves in and out, and cleans up.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { decodeProjectBundle, readProject, writeProject } from '../dist/projectBundle.js';
import { FileBytes } from '../dist/fileBytes.js';
import { decodeExtras, encodeExtras } from '../dist/projectExtras.js';
import { DiskContextStore } from '../dist/store.js';
import { later, workspace } from './client.mjs';

const { RZWEB_FIXTURES: fixtures, RZWEB_WASM_DIR, RZWEB_NATIVE, RZWEB_OLDER_NATIVE, RZWEB_CONTAINERS } = process.env;
const skip = !RZWEB_WASM_DIR || !fixtures;
const at = name => join(fixtures, name);
const entryOf = async (call, context_id) => (await call('list_records', { context_id, table: 'iej' })).items[0].address;

test('other users of the computer cannot look into the library', { skip: process.platform === 'win32' }, async t => {
  const { root } = await workspace(t);
  const own = new DiskContextStore(join(root, 'new', 'library'));
  const { id } = await own.createContext({ name: 'one', data: Uint8Array.of(1), rzdb: Uint8Array.of(2) });
  for (const folder of ['new', 'new/library', 'new/library/artifacts', 'new/library/contexts', 'new/library/revisions', 'new/library/revisions/' + id]) {
    assert.equal((await stat(join(root, folder))).mode & 0o777, 0o700, folder);
  }
});

test('one save reads only the history of its own project', async t => {
  const { store, root } = await workspace(t);
  const one = await store.createContext({ name: 'one', data: Uint8Array.of(1), rzdb: Uint8Array.of(2) });
  const two = await store.createContext({ name: 'two', data: Uint8Array.of(1), rzdb: Uint8Array.of(2) });
  assert.deepEqual((await readdir(join(root, 'revisions'))).sort(), [one.id, two.id].sort());
  await rm(join(root, 'revisions', two.id), { recursive: true });
  await writeFile(join(root, 'revisions', two.id), 'not a folder');
  assert.ok(await store.commitRevision(one.id, Uint8Array.of(3), 'edits'));
  assert.equal((await store.listRevisions(one.id)).length, 2);
});

test('history written by an earlier release in one shared folder is read, extended and pruned', async t => {
  const { store, root } = await workspace(t);
  const ctx = await store.createContext({ name: 'old', data: Uint8Array.of(1), rzdb: Uint8Array.of(2) });
  for (let i = 0; i < 9; i++) await store.commitRevision(ctx.id, Uint8Array.of(i), 'edits');
  const folder = join(root, 'revisions', ctx.id);
  for (const name of await readdir(folder)) await rename(join(folder, name), join(root, 'revisions', name));
  await rm(folder, { recursive: true });

  const later = new DiskContextStore(root);
  assert.deepEqual(await later.getCurrentRzdb(ctx.id), Uint8Array.of(8));
  const [newest, oldest] = [(await later.listRevisions(ctx.id))[0], (await later.listRevisions(ctx.id)).at(-2)];
  await later.pinRevision(ctx.id, newest.id, true);
  for (let i = 0; i < 3; i++) await later.commitRevision(ctx.id, Uint8Array.of(20 + i), 'edits');
  const kept = await later.listRevisions(ctx.id);
  assert.equal(kept.length, 12);
  assert.ok(kept.find(row => row.id === newest.id).pinned);
  assert.ok(!kept.some(row => row.id === oldest.id));
  await later.delete(ctx.id);
  assert.deepEqual(await readdir(join(root, 'revisions')), []);
});

test('the number of autosaves and the size of the library can be limited', async t => {
  const { store } = await workspace(t, false, false, { autosaves: 2, budget: 5000 });
  const small = await store.createContext({ name: 'small', data: Uint8Array.of(1), rzdb: Uint8Array.of(1) });
  for (let i = 0; i < 4; i++) await store.commitRevision(small.id, new Uint8Array(400).fill(i), 'edits');
  assert.deepEqual((await store.listRevisions(small.id)).map(row => row.reason), ['edits', 'edits', 'open']);

  const large = await store.createContext({ name: 'large', data: new Uint8Array(4200), rzdb: Uint8Array.of(1) });
  await store.commitRevision(large.id, new Uint8Array(400), 'edits');
  assert.deepEqual((await store.listRevisions(small.id)).map(row => row.reason), ['edits', 'open']);
  const usage = await store.usage();
  assert.equal(usage.originals, 4201);
  assert.equal(usage.limit, 5000);
  assert.equal(usage.excess, Math.max(0, usage.total - 5000));
  assert.equal(usage.projects.find(row => row.context_id === small.id).revisions, 2);
  assert.throws(() => new DiskContextStore('unused', { autosaves: 0 }), /autosaves/);
  assert.throws(() => new DiskContextStore('unused', { budget: -1 }), /storage/);
});

test('the last analysis before the first change outlives the autosaves', async t => {
  const { store } = await workspace(t, false, false, { autosaves: 2 });
  const { id } = await store.createContext({ name: 'long', data: Uint8Array.of(1), rzdb: Uint8Array.of(0) });
  await store.commitRevision(id, Uint8Array.of(1), 'analysis');
  const finished = await store.commitRevision(id, Uint8Array.of(2), 'analysis');
  for (let i = 3; i < 8; i++) await store.commitRevision(id, Uint8Array.of(i), 'edits');
  const kept = await store.listRevisions(id);
  assert.deepEqual(kept.map(row => row.reason), ['edits', 'edits', 'analysis', 'open']);
  assert.equal(kept[2].id, finished.id);
});

test('the storage limit leaves the last analysis before the first change alone', async t => {
  const { store } = await workspace(t, false, false, { budget: 1000 });
  const { id } = await store.createContext({ name: 'limited', data: Uint8Array.of(1), rzdb: Uint8Array.of(0) });
  const finished = await store.commitRevision(id, new Uint8Array(400), 'analysis');
  for (let i = 1; i < 4; i++) await store.commitRevision(id, new Uint8Array(400).fill(i), 'edits');
  const kept = await store.listRevisions(id);
  assert.deepEqual(kept.map(row => row.reason), ['edits', 'analysis', 'open']);
  assert.equal(kept[1].id, finished.id);
  assert.ok((await store.usage()).excess > 0);
});

test('a project name keeps its letters and loses what hides or reorders text', async t => {
  const { store, call } = await workspace(t, true);
  const { id } = await store.createContext({ name: 'größe\u202egnp.exe\n', data: Uint8Array.of(1), origin: { kind: 'import', name: 'a\u2067b' } });
  const { name, origin } = await call('context_get', { context_id: id });
  assert.deepEqual([name, origin.name], ['größegnp.exe', 'ab']);
  await call('context_update', { context_id: id, name: '名前\u200e\u0000' });
  assert.equal((await call('context_get', { context_id: id })).name, '名前');
  await call('context_update', { context_id: id, name: '\u202e' }, true);
  assert.equal((await call('context_fork', { context_id: id, name: 'copy\u202e' })).name, 'copy');
  await call('context_fork', { context_id: id, name: ' \u202e' }, true);
  assert.equal((await call('context_fork', { context_id: id })).name, '名前 (fork)');
});

test('the library is searched, organised and cleaned up through tools', async t => {
  const { store, call, client, root } = await workspace(t, true);
  const ids = [];
  for (let i = 0; i < 30; i++) ids.push((await store.createContext({ name: 'file ' + i, data: Uint8Array.of(7) })).id);
  const page = await call('context_list', { query: 'FILE 1', offset: 2, limit: 3 });
  assert.equal(page.total, 11);
  assert.equal(page.items.length, 3);
  await call('context_update', { context_id: ids[4], name: 'renamed', notes: 'first\nsecond', tags: ['net', 'net', ' lib '], pinned: true });
  await call('context_update', { context_id: ids[5], archived: true });
  const all = await call('context_list', {});
  assert.equal(all.total, 29);
  assert.equal(all.items[0].name, 'renamed');
  assert.deepEqual(all.items[0].tags, ['net', 'lib']);
  assert.equal('notes' in all.items[0], false);
  assert.equal((await call('context_get', { context_id: ids[4] })).notes, 'first\nsecond');
  assert.deepEqual((await call('context_list', { query: 'net' })).items.map(row => row.id), [ids[4]]);
  const archive = await call('context_list', { archived: true });
  assert.deepEqual(archive.items.map(row => row.id), [ids[5]]);
  assert.equal(archive.elsewhere, undefined);
  const missed = await call('context_list', { query: 'file 5' });
  assert.equal(missed.total, 0);
  assert.equal(missed.elsewhere, '1 archived project matches as well. archived: true lists it.');
  assert.equal((await call('context_list', { query: 'file 2', archived: true })).elsewhere, '11 active projects match as well. archived: false lists them.');
  await call('context_update', { context_id: ids[4], name: '  ' }, true);

  const hash = all.items[0].artifactHash;
  assert.match((await call('context_delete', { context_id: ids[0], name: 'file 1' }, true)).message, /name/);
  for (const [i, id] of ids.entries()) {
    assert.ok(await store.getArtifact(hash));
    await call('context_delete', { context_id: id, name: i === 4 ? 'renamed' : 'file ' + i });
  }
  assert.equal(await store.getArtifact(hash), null);
  assert.deepEqual(await readdir(join(root, 'artifacts')), []);
  const usage = await call('storage_report', {});
  assert.equal(usage.total, 0);

  const { tools } = await client.listTools();
  assert.ok(tools.some(tool => tool.name === 'context_delete'));
});

test('a copy takes the notes along and then has its own', async t => {
  const { store, call } = await workspace(t, true);
  const { id } = await store.createContext({ name: 'first', data: Uint8Array.of(7) });
  await call('context_update', { context_id: id, notes: 'über π' });
  const { id: copy } = await call('context_fork', { context_id: id });
  await call('context_update', { context_id: id, notes: '' });
  const notes = async context_id => (await call('context_get', { context_id })).notes;
  assert.deepEqual([await notes(id), await notes(copy)], ['', 'über π']);
});

const kept = {
  notes: 'key at 0x40', tags: ['harbour', 'λιμάνι'],
  bookmarks: [{ address: 4096, name: 'start' }, { address: '0xffff800000001000', name: 'high' }],
  // as the page saves them.
  searches: [
    { name: 'mains', query: { mode: 'records', search: { domain: 'functions', query: 'main', functionAddress: 4096, caseSensitive: true, exact: false, reverse: false, whole: false } } },
    { name: 'magic', query: { mode: 'bytes', pattern: { text: '7f 45', kind: 'hex', encoding: 'utf8', caseInsensitive: false, intWidth: 4, floatWidth: 4, bigEndian: false }, start: 0, reverse: false, alignment: 1 } },
    { name: 'words', query: { mode: 'mapped', pattern: { text: 'l.b', kind: 'regex', encoding: 'utf8', caseInsensitive: true }, start: 4194304, reverse: true } },
  ],
};

test('notes, tags, bookmarks and saved searches come with a project file, can be found and changed, and leave with it', { skip }, async t => {
  const { call, client, root } = await workspace(t, true);
  const { context_id: first } = await call('context_create', { path: at('tiny') });
  const file = name => join(root, name + '.rzwebprj');
  const packed = async (context_id, name) => {
    await call('context_export_bundle', { context_id, path: file(name) });
    return readProject(new Uint8Array(await readFile(file(name))));
  };
  const { name, binary, rzdb, metadata } = await packed(first, 'plain');
  await writeFile(file('page'), await writeProject(name, binary, rzdb, metadata, encodeExtras({ ...kept, original: FileBytes.of(binary) }, FileBytes.of(binary))));
  const { context_id } = await call('context_import', { path: file('page') });

  const { notes, tags, bookmarks, searches } = await call('context_get', { context_id });
  assert.deepEqual({ notes, tags }, { notes: kept.notes, tags: kept.tags });
  assert.deepEqual(bookmarks, [{ address: '0x1000', name: 'start' }, { address: '0xffff800000001000', name: 'high' }]);
  assert.deepEqual(searches, [
    { name: 'mains', tool: 'search_records', arguments: { domain: 'functions', query: 'main', case_sensitive: true, function_address: '0x1000' } },
    { name: 'magic', tool: 'search_file', arguments: { query: '7f 45', kind: 'hex', space: 'file', start: '0x0' } },
    { name: 'words', tool: 'search_file', arguments: { query: 'l.b', kind: 'regex', space: 'mapped', encoding: 'utf8', fold_ascii: true, start: '0x400000', reverse: true } },
  ]);
  assert.equal((await call('search_file', { context_id, ...searches[1].arguments })).matches[0], 0);
  assert.ok((await call('search_file', { context_id, ...searches[2].arguments })).count);
  for (const query of ['harbour', '#λιμ', 'KEY AT']) assert.deepEqual((await call('context_list', { query })).items.map(row => row.id), [context_id], query);
  const [row] = (await call('context_list', { query: 'harbour' })).items;
  assert.deepEqual(['notes', 'bookmarks', 'searches'].filter(key => key in row), []);

  // nothing changes on the way out, in a fork or in another start of the same file.
  const mine = ({ notes, tags, bookmarks, searches }) => ({ notes, tags, bookmarks, searches });
  const left = async (id, name) => { const project = await packed(id, name); return mine(await decodeExtras(project, FileBytes.of(project.binary))); };
  assert.deepEqual(await left(context_id, 'back'), kept);
  assert.deepEqual(await left((await call('context_fork', { context_id })).id, 'fork'), kept);
  assert.deepEqual((await call('context_get', { context_id: (await call('context_start_again', { context_id })).context_id })).tags, kept.tags);

  const changed = await call('context_update', {
    context_id, tags: ['quay, pier', 'pier'], bookmarks: [{ address: '0x1000' }, { address: '0x401000', name: 'text' }],
    searches: [{ name: 'mains', tool: null }, { name: 'words', tool: 'search_records', arguments: { domain: 'strings', query: 'libc' } }],
  });
  assert.deepEqual(changed.tags, ['quay', 'pier']);
  assert.deepEqual(changed.bookmarks, [{ address: '0xffff800000001000', name: 'high' }, { address: '0x401000', name: 'text' }]);
  assert.deepEqual(changed.searches.map(({ name, tool }) => [name, tool]), [['magic', 'search_file'], ['words', 'search_records']]);
  assert.deepEqual(await left(context_id, 'changed'), {
    notes: kept.notes, tags: ['quay', 'pier'], bookmarks: [kept.bookmarks[1], { address: 0x401000, name: 'text' }],
    searches: [kept.searches[1], { name: 'words', query: { mode: 'records', search: { domain: 'strings', query: 'libc' } } }],
  });
  const wrong = await client.callTool({ name: 'context_update', arguments: { context_id, name: 'other', searches: [{ name: 'bad', tool: 'search_file', arguments: { query: 'x', kind: 'hex', page: 1 } }] } });
  assert.ok(wrong.isError && /page/.test(wrong.content[0].text), wrong.content[0].text);
  for (const [tool, args] of [
    ['search_file', { kind: 'hex', start: '20000000000000' }], ['search_file', { kind: 'hex', space: 'mapped', end: 'ffffffffffffffff' }],
    ['search_records', { domain: 'strings', start: 'ffffffffffffffff' }],
  ]) {
    const { code, message } = await call('context_update', { context_id, searches: [{ name: 'far', tool, arguments: { query: '41', ...args } }] }, true);
    assert.deepEqual([code, message.slice(0, 43)], ['invalid-argument', 'A search cannot be kept with this place. Of']);
    assert.equal((await call('context_get', { context_id })).id, context_id);
  }
  assert.equal((await call('context_update', { context_id, name: 'other', searches: [{ name: 'bad', tool: 'search_file', arguments: { query: 'x.', kind: 'regex' } }] }, true)).code, 'invalid-argument');
  assert.equal((await call('context_get', { context_id })).name, name);
});

test('cleaning up needs edit access', async t => {
  const { store, call } = await workspace(t);
  const { id, name } = await store.createContext({ name: 'kept', data: Uint8Array.of(7) });
  assert.equal((await call('context_delete', { context_id: id, name }, true)).code, 'not-permitted');
  assert.equal((await call('context_update', { context_id: id, name: 'other' }, true)).code, 'not-permitted');
  assert.equal((await store.get(id)).name, 'kept');
});

test('a job whose process is gone is reported as interrupted and can be started again', { skip }, async t => {
  const { store, call, root } = await workspace(t, true);
  const { context_id } = await call('context_create', { path: at('tiny') });
  const module = new URL('../dist/store.js', import.meta.url).href;
  await promisify(execFile)(process.execPath, ['--input-type=module', '-e',
    `import { DiskContextStore } from ${JSON.stringify(module)};
     await new DiskContextStore(process.argv[1]).recordAnalysisJob(process.argv[2], 'gone', 'analyzing', 2, 'aaa');
     process.exit(0);`, root, context_id]);
  const status = await call('analysis_status', { context_id });
  assert.equal(status.job, 'interrupted');
  assert.equal(status.stage, 'aaa');
  assert.equal((await call('context_list', {})).items[0].job, 'interrupted');
  await call('analysis_start', { context_id, depth: 1 });
  const done = await call('analysis_status', { context_id });
  assert.deepEqual([done.job, done.depth, done.requested_depth, done.stage], ['idle', 1, 1, undefined]);

  await store.recordAnalysisJob(context_id, 'here', 'analyzing', 2, 'aa');
  assert.equal((await call('analysis_status', { context_id })).job, 'analyzing');
  assert.match((await call('context_delete', { context_id, name: 'tiny' }, true)).message, /analyzed/);
});

test('a file keeps the base it was opened at', { skip }, async t => {
  const { call, root } = await workspace(t, true, true);
  const base = '0x500000';
  const { context_id } = await call('context_create', { path: at('debug-pie'), load_base: base });
  const entry = await entryOf(call, context_id);
  assert.ok(BigInt(entry) > BigInt(base) && BigInt(entry) < BigInt(base) + 0x10000n, entry);
  await call('analysis_start', { context_id, depth: 1 });
  await call('set_comment', { context_id, address: entry, text: 'start' });
  const functions = (await call('list_functions', { context_id })).items.map(row => row.address);
  assert.ok(functions.includes(entry));

  await call('context_create', { path: at('tiny') });
  assert.equal(await entryOf(call, context_id), entry);
  assert.deepEqual((await call('analysis_start', { context_id, depth: 1 })).phases, []);
  const fork = await call('context_fork', { context_id });
  assert.equal(fork.loadBase, base);
  assert.equal(await entryOf(call, fork.id), entry);

  const path = join(root, 'moved.rzwebprj');
  await call('context_export_bundle', { context_id, path });
  assert.equal((await call('context_export_bundle', { context_id, path: join(root, 'older.rzwebprj'), format: 'legacy' }, true)).code, 'unsupported');
  const imported = await call('context_import', { path });
  assert.equal(await entryOf(call, imported.context_id), entry);
  assert.deepEqual((await call('list_functions', imported)).items.map(row => row.address), functions);

  const extra = join(root, 'four.bin');
  await writeFile(extra, 'four');
  await call('attach_file', { context_id, path: extra });
  await call('command', { context_id, command: 'o+ four.bin 0xa00000' });
  await call('command', { context_id, command: 'o- 7' });
  assert.equal((await call('context_get', { context_id })).loadBase, base);
  assert.match((await call('command', { context_id, command: 'iI' }, true)).advice, /ou <number>/);
  await call('command', { context_id, command: 'ou 3' });

  const moved = '0x900000';
  await call('command', { context_id, command: 'oob ' + moved });
  await call('context_create', { path: at('tiny') });
  assert.equal(BigInt(await entryOf(call, context_id)), BigInt(entry) - BigInt(base) + BigInt(moved));
  assert.equal((await call('context_get', { context_id })).loadBase, moved);
  assert.match((await call('context_create', { path: at('raw.bin'), load_base: base }, true)).message, /base/);
});

test('a string of a raw file has the address where it is mapped', { skip }, async t => {
  const { call, root } = await workspace(t, true);
  const path = join(root, 'text.bin');
  const data = Buffer.alloc(0x60);
  data.set([0x55, 0x48, 0x8d, 0x3d, 0x18, 0, 0, 0, 0x5d, 0xc3]); // push rbp; lea rdi, [0x20]; pop rbp; ret
  data.write('first text', 0x20);
  data.write('second text', 0x40);
  await writeFile(path, data);
  const target = { arch: 'x86', bits: 64, bigEndian: false, base: '0x10000' };
  const regions = [{ offset: 0, address: '0x10000', size: 0x20 }, { offset: 0x20, address: '0x800000', size: 0x20 }];
  for (const [mapped, first, second] of [[target, '0x10020', '0x10040'], [{ ...target, regions }, '0x800000', null]]) {
    const { context_id } = await call('context_create', { path, target: mapped });
    const { items } = await call('list_strings', { context_id });
    assert.deepEqual(items.map(row => [row.string, row.address, row.file_offset]), [['first text', first, 0x20], ['second text', second, 0x40]]);
    const records = await call('list_records', { context_id, table: 'izzj' });
    assert.deepEqual(records.items.map(row => [row.address, row.file_offset]), [[first, 0x20], [second, 0x40]]);
    const search = await call('search_records', { context_id, domain: 'strings', query: 'text' });
    assert.deepEqual(search.hits.map(hit => [hit.address, hit.offset]), [[first, 0x20], [second, 0x40]]);
    assert.equal((await call('read_bytes', { context_id, space: 'mapped', address: first, length: 5 })).hex, Buffer.from('first').toString('hex'));
    if (mapped.regions) continue;
    await call('edit_function_analysis', { context_id, address: '0x10000', change: { kind: 'create', name: 'reader' } });
    assert.deepEqual((await call('xrefs', { context_id, address: first })).to.map(ref => ref.address), ['0x10001']);
  }
});

test('strings can be read from another length and in another encoding for one call', { skip }, async t => {
  const { call, client, engine, root } = await workspace(t, true);
  const path = join(root, 'prices');
  const price = Buffer.from('d7d9c9c3c5405bf4f2', 'hex'); // PRICE £42 in british ebcdic
  await writeFile(path, Buffer.concat([await readFile(at('tiny')), Buffer.from('\0\0abc\0\0'), price, Buffer.alloc(2)]));
  const { context_id } = await call('context_create', { path });
  const list = async options => (await call('list_strings', { context_id, limit: 1000, ...options })).items;
  const usual = await list({});
  assert.ok(!usual.some(row => ['abc', 'PRICE £42'].includes(row.string)));
  const { encoding, section } = usual.find(row => row.string === 'crt1.o');
  assert.deepEqual([encoding, section], ['ascii', '.strtab']);
  const offset = (await readFile(path)).indexOf('abc');
  assert.deepEqual((await list({ min_length: 3 })).filter(row => row.string === 'abc'),
    [{ address: null, string: 'abc', length: 3, encoding: 'ascii', section: '', file_offset: offset }]);
  assert.deepEqual((await list({ encoding: 'ebcdicuk', contains: 'price' })).map(row => [row.string, row.encoding, row.file_offset]),
    [['PRICE £42', 'ebcdicuk', offset + 5]]);
  assert.equal(engine.cmd('e search.str.min_length;e str.encoding').trim(), '4\nguess');
  assert.deepEqual(await list({}), usual);
  const texts = await call('list_strings', { context_id, limit: 1000, guesses: false });
  assert.deepEqual([texts.items, texts.guesses_left_out], [usual.filter(row => !row.guess), usual.filter(row => row.guess).length]);
  assert.ok(texts.guesses_left_out && usual.find(row => row.string === 'PRICE $42').guess);
  const { hits } = await call('search_records', { context_id, domain: 'strings', query: 'price' });
  assert.deepEqual(hits.map(hit => [hit.label, hit.guess]), [['PRICE $42', true]]);
  const refused = await client.callTool({ name: 'list_strings', arguments: { context_id, min_length: 0 } });
  assert.match(refused.content[0].text, /min_length/);
});

test('byte edits are part of the project', { skip }, async t => {
  const { call, store, root } = await workspace(t, true, true);
  const { context_id } = await call('context_create', { path: at('tiny') });
  const address = await entryOf(call, context_id);
  const read = async id => (await call('read_bytes', { context_id: id, space: 'mapped', address, length: 4 })).hex;
  const before = await read(context_id);
  await call('analysis_start', { context_id, depth: 1 });
  const [analyzed] = (await call('context_get', { context_id })).revisions;
  const patched = await call('command', { context_id, command: 'wx 9090 @ ' + address });
  assert.ok(patched.revision_id && patched.revision_id !== analyzed.id);
  assert.equal(await read(context_id), '9090' + before.slice(4));
  await call('command', { context_id, command: 'wx 91 @ ' + address });

  await call('context_create', { path: at('pe64.exe') });
  assert.equal(await read(context_id), '9190' + before.slice(4));
  const info = await call('context_get', { context_id });
  assert.equal(info.achievedDepth, 0);
  const original = await readFile(at('tiny'));
  assert.deepEqual(Buffer.from((await store.getArtifact(info.artifactHash)).data.whole()), original);

  const bytes = join(root, 'tiny.patched');
  await call('context_export_bundle', { context_id, path: bytes, format: 'binary' });
  const image = await readFile(bytes);
  assert.deepEqual([...image.keys()].filter(i => image[i] !== original[i]).map(i => image[i]), [0x91, 0x90]);
  assert.equal((await call('context_export_bundle', { context_id, path: join(root, 'tiny'), format: 'binary' }, true)).code, 'invalid-path');

  const path = join(root, 'patched.rzwebprj');
  await call('context_export_bundle', { context_id, path });
  const project = await readProject(new Uint8Array(await readFile(path)));
  const extras = await decodeExtras(project, FileBytes.of(project.binary));
  assert.deepEqual(Buffer.from(extras.original.whole()), original);
  assert.equal(extras.edits.edits.length, 2);
  const changed = [...project.binary.keys()].filter(i => project.binary[i] !== original[i]);
  assert.equal(changed.length, 2);
  assert.equal(project.binary[changed[0]], 0x91);

  const imported = await call('context_import', { path });
  assert.equal(await read(imported.context_id), '9190' + before.slice(4));
  assert.equal((await call('context_get', imported)).artifactHash, info.artifactHash);
  const fork = await call('context_fork', { context_id });
  assert.equal(await read(fork.id), '9190' + before.slice(4));

  await call('context_restore_revision', { context_id, revision_id: analyzed.id });
  assert.equal(await read(context_id), before);
  assert.equal(await read(fork.id), '9190' + before.slice(4));
  const found = await call('search_file', { context_id: fork.id, kind: 'hex', query: '9190' + before.slice(4) });
  assert.deepEqual([found.matches.length, found.source], [1, 'edited']);
});

test('a changed file size is kept and an unusable one is undone', { skip }, async t => {
  const { call } = await workspace(t, true, true);
  const { context_id } = await call('context_create', { path: at('raw.bin') });
  const { size } = await call('read_bytes', { context_id, space: 'file', address: '0', length: 1 });
  await call('command', { context_id, command: 'r+ 16' });
  await call('context_create', { path: at('tiny') });
  assert.equal((await call('read_bytes', { context_id, space: 'file', address: '0', length: 1 })).size, size + 16);
  const head = (await call('context_get', { context_id })).currentRevisionId;
  await call('command', { context_id, command: 'r 0' }, true);
  assert.equal((await call('context_get', { context_id })).currentRevisionId, head);
  assert.equal((await call('read_bytes', { context_id, space: 'file', address: '0', length: 1 })).size, size + 16);
});

test('raw commands alone cannot change bytes and say so', { skip }, async t => {
  const { call } = await workspace(t, false, true);
  const { context_id } = await call('context_create', { path: at('tiny') });
  const address = await entryOf(call, context_id);
  const answer = await call('command', { context_id, command: 'wx 9090 @ ' + address }, true);
  assert.match(answer.log, /Could not write/);
  assert.equal(answer.code, 'not-permitted');
  // these report success on a locked file.
  for (const command of ['wao nop', 'wB 3', 'r 100']) assert.match((await call('command', { context_id, command }, true)).message, /--allow-write/);
  assert.doesNotMatch((await call('read_bytes', { context_id, space: 'mapped', address, length: 2 })).hex, /9090/);
});

test('raw commands alone drop what they change', { skip }, async t => {
  const { call, store } = await workspace(t, false, true);
  const { context_id } = await call('context_create', { path: at('tiny') });
  await call('analysis_start', { context_id, depth: 1 });
  const saved = await store.get(context_id);
  const run = (command, failure) => call('command', { context_id, command }, failure);
  const code = (await run('afl~main;p8 4 @ main')).output;
  for (const command of ['CCu note @ main', 'pd 1\rCCu note @ main', 'axm main @ entry0', 'CCu note @@= main sym.inc', 'afn other main', 'oob 0x500000']) {
    const answer = await run(command, true);
    assert.deepEqual([answer.code, answer.revision_id], ['not-permitted', saved.currentRevisionId], command);
  }
  assert.equal((await run('afl~main;p8 4 @ main')).output, code);
  assert.equal((await run('CC. @ main')).output, '');
  // settings belong to the project too. the output is still there.
  assert.match((await run('e asm.offset=false;pd 1 @ main', true)).output, /push/);
  assert.deepEqual(await store.get(context_id), saved);
});

test('a raw command says where the next one starts', { skip: skip || !RZWEB_NATIVE }, async t => {
  const { call } = await workspace(t, false, true);
  const { context_id } = await call('context_create', { path: at('tiny') });
  await call('analysis_start', { context_id, depth: 1 });
  const run = (command, failure) => call('command', { context_id, command }, failure);
  const { stdout } = await promisify(execFile)(RZWEB_NATIVE, ['-N', '-qq', '-e', 'scr.color=0', '-c', 's;s main;s;sd 4;s', at('tiny')]);
  const [entry, main, next] = stdout.trim().split('\n');
  assert.equal((await run('pd 1')).seek, entry);
  assert.equal((await run('s main')).seek, main);
  assert.equal((await run('nosuchcommand', true)).seek, main);
  assert.equal((await run('e scr.color=3;sd 4', true)).seek, null, 'the change was dropped, and the place with it');
  assert.equal((await run('s')).output.trim(), entry);
  await run('s main');
  assert.equal((await run('sd 4')).seek, next);
});

test('bytes are read from the file and from memory', { skip }, async t => {
  const { call } = await workspace(t);
  const { context_id } = await call('context_create', { path: at('high.elf') });
  const file = await readFile(at('high.elf'));
  const whole = await call('read_bytes', { context_id, space: 'file', address: '0x0', length: 16 });
  assert.deepEqual([whole.hex, whole.size, whole.next], [file.subarray(0, 16).toString('hex'), file.length, '0x10']);
  const last = await call('read_bytes', { context_id, space: 'file', address: '0x' + (file.length - 1).toString(16), length: 64 });
  assert.deepEqual([last.length, last.next, last.addresses], [1, null, []]);
  await call('read_bytes', { context_id, space: 'file', address: '0x' + file.length.toString(16), length: 1 }, true);
  const address = await entryOf(call, context_id);
  const code = await call('read_bytes', { context_id, space: 'mapped', address, length: 8 });
  assert.equal(code.address, address);
  assert.match(code.permissions, /x/);
  assert.equal(code.hex, file.subarray(Number(code.file_offset), Number(code.file_offset) + 8).toString('hex'));
  assert.equal(code.stored, true);
  assert.deepEqual((await call('read_bytes', { context_id, space: 'file', address: code.file_offset, length: 1 })).addresses, [address]);
  await call('read_bytes', { context_id, space: 'mapped', address: '0x10', length: 1 }, true);

  const { context_id: program } = await call('context_create', { path: at('debug-pie') });
  const [bss] = (await call('list_records', { context_id: program, table: 'iSj', query: '.bss' })).items;
  const blank = await call('read_bytes', { context_id: program, space: 'mapped', address: bss.address, length: 4 });
  assert.deepEqual([blank.hex, blank.stored, blank.file_offset], ['00000000', false, null]);
});

test('a project saved by Rizin loads into the project of its own file only', { skip: skip || !RZWEB_NATIVE }, async t => {
  const { call, root } = await workspace(t, true);
  const { context_id } = await call('context_create', { path: at('tiny') });
  await call('analysis_start', { context_id, depth: 1 });
  const address = await entryOf(call, context_id);
  await call('set_comment', { context_id, address, text: 'from here' });
  const raw = join(root, 'tiny.rzdb');
  assert.match((await call('context_export_bundle', { context_id, path: raw }, true)).message, /format/);
  await call('context_export_bundle', { context_id, path: raw, format: 'raw' });
  const native = async (...commands) => (await promisify(execFile)(RZWEB_NATIVE,
    ['-N', '-qq', '-e', 'scr.color=0', ...commands.flatMap(command => ['-c', command]), at('tiny')])).stdout;
  assert.match(await native('Poo ' + raw, 'CC. @ ' + address), /from here/);

  const saved = join(root, 'native.rzdb');
  await native('aa', 'CCu by rizin @ ' + address, 'Ps ' + saved);
  const other = { context_id: (await call('context_create', { path: at('pe64.exe') })).context_id };
  const head = (await call('context_get', other)).currentRevisionId;
  assert.match((await call('context_import', { ...other, path: saved }, true)).detail, /addresses/);
  assert.equal((await call('context_get', other)).currentRevisionId, head);
  assert.match((await call('context_import', { path: saved }, true)).message, /context_id/);
  await call('context_import', { context_id, path: saved });
  assert.equal((await call('disasm', { context_id, address, count: 1 })).rows[0].comment, 'by rizin');

  await native('aa', 'CCu packed @ ' + address, 'e prj.compress=true', 'Ps ' + saved);
  const packed = await readFile(saved);
  assert.deepEqual([...packed.subarray(0, 2)], [0x1f, 0x8b]);
  assert.match((await call('context_import', { path: saved }, true)).message, /context_id/);
  await call('context_import', { context_id, path: saved });
  assert.equal((await call('disasm', { context_id, address, count: 1 })).rows[0].comment, 'packed');
  const whole = await readFile(raw);
  const kept = (await call('context_get', { context_id })).currentRevisionId;
  for (const [data, reason] of [[whole.subarray(0, whole.length >> 1), /invalid content/], [packed.subarray(0, packed.length >> 1), /It ends in the middle/],
    [Buffer.from(whole.toString('latin1').replace('/core/file\n', '$&\x9c'), 'latin1'), /UTF-8/]]) {
    await writeFile(saved, data);
    const { code, message, detail } = await call('context_import', { context_id, path: saved }, true);
    assert.equal(code, 'damaged-project');
    assert.match(detail ?? message, /^This Rizin project was cut off or changed\. Copy or download it again, or save it again in Rizin\. /);
    assert.match(detail ?? message, reason);
    assert.equal((await call('context_get', { context_id })).currentRevisionId, kept);
  }
  await writeFile(saved, whole.toString('latin1').replace(/^version=\d+$/m, 'version=9999'), 'latin1');
  assert.match((await call('context_import', { context_id, path: saved }, true)).detail, /newer version/);
  await writeFile(saved, gzipSync(await readFile(at('tiny'))));
  assert.match((await call('context_import', { context_id, path: saved }, true)).message, /is no project/);
  assert.match((await call('context_import', { ...other, path: raw }, true)).detail, /another file/);

  const legacy = join(root, 'old.rzwebprj');
  await call('context_export_bundle', { context_id, path: legacy, format: 'legacy' });
  const old = decodeProjectBundle(new Uint8Array(await readFile(legacy)));
  assert.deepEqual(Buffer.from(old.binary), await readFile(at('tiny')));
  assert.match(Buffer.from(old.rzdb).toString('latin1', 0, 60), /^version=25$/m);
});

for (const [format, natives] of [['raw', [RZWEB_NATIVE]], ['raw-0.9', [RZWEB_NATIVE, RZWEB_OLDER_NATIVE]]]) {
  test(`a ${format} project opens in Rizin with the binary beside it`, { skip: skip || !RZWEB_NATIVE, timeout: 300000 }, async t => {
    const { call, root } = await workspace(t, true, true);
    const { context_id } = await call('context_create', { path: at('tiny') });
    await call('analysis_start', { context_id, depth: 1 });
    const address = await entryOf(call, context_id);
    await call('set_comment', { context_id, address, text: 'from here' });
    await call('rename_function', { context_id, address, name: 'kept_name' });
    const give = async (folder, args = {}) => {
      await mkdir(join(root, folder));
      const path = join(root, folder, 'work.rzdb');
      return { path, ...await call('context_export_bundle', { context_id, path, format, ...args }) };
    };
    const plain = await give('plain');
    assert.match(plain.open_with, /^Put tiny into the same folder and open both with "rizin -p work\.rzdb"/);
    await copyFile(at('tiny'), join(root, 'plain', 'tiny'));

    // bytes that were changed here are only in the exported binary.
    await call('command', { context_id, command: 'wx 9090 @ ' + address });
    const changed = await give('changed');
    assert.match(changed.open_with, /name it tiny\.patched\..*Put tiny\.patched into/);
    await call('context_export_bundle', { context_id, path: join(root, 'changed', 'tiny.patched'), format: 'binary' });

    const look = ['-c', 'CC. @ ' + address, '-c', 'afl~kept_name', '-c', 'p8 2 @ ' + address];
    for (const program of natives.filter(Boolean)) {
      const run = async (...args) => (await promisify(execFile)(program, ['-N', '-qq', '-e', 'scr.color=0', ...args], { cwd: tmpdir() })).stdout;
      for (const [{ path }, bytes] of [[plain, /^(?!9090)[0-9a-f]{4}$/m], [changed, /^9090$/m]]) {
        for (const answer of [await run('-p', path, ...look), await run('-c', 'Po ' + path, ...look, '--')]) {
          assert.match(answer, /from here[^]*kept_name/);
          assert.match(answer, bytes);
        }
      }
      assert.match(await run('-c', 'Poo ' + plain.path, ...look, at('tiny')), /from here[^]*kept_name/);
      // what rizin saves then is taken back.
      const saved = join(root, 'saved.rzdb');
      await run('-p', changed.path, '-c', 'CCu later @ ' + address, '-c', 'Ps ' + saved);
      await call('context_import', { context_id, path: saved });
      assert.equal((await call('disasm', { context_id, address, count: 1 })).rows[0].comment, 'later');
    }
  });
}

test('objects inside an archive or universal binary open by name', { skip: skip || !RZWEB_CONTAINERS }, async t => {
  const { call } = await workspace(t);
  const names = (await readdir(RZWEB_CONTAINERS)).filter(name => /\.a$|universal/.test(name));
  assert.ok(names.length >= 2, names.join());
  for (const name of names) {
    const path = join(RZWEB_CONTAINERS, name);
    const listed = await call('context_create', { path });
    assert.equal(listed.context_id, undefined);
    assert.ok(listed.members.length, name);
    const [{ index, name: label }] = listed.members;
    const opened = { context_id: (await call('context_create', { path, member: index })).context_id };
    const ctx = await call('context_get', opened);
    assert.equal(ctx.name, name + ' · ' + label);
    assert.deepEqual([ctx.origin.kind, ctx.origin.name], ['member', name]);
    assert.ok((await call('list_records', { ...opened, table: 'iSj' })).total > 0);
  }
  await call('context_create', { path: join(RZWEB_CONTAINERS, names[0]), member: 9999 }, true);
});

test('a project names its origin and the ones that share its file', { skip }, async t => {
  const { call, root } = await workspace(t);
  const first = await call('context_create', { path: at('tiny') });
  assert.deepEqual(first.existing, []);
  const second = await call('context_create', { path: at('tiny'), name: 'again' });
  assert.deepEqual(second.existing.map(row => [row.context_id, row.name]), [[first.context_id, 'tiny']]);
  const fork = await call('context_fork', { context_id: first.context_id });
  assert.deepEqual(fork.origin, { kind: 'fork', name: 'tiny' });
  const path = join(root, 'given.rzwebprj');
  await call('context_export_bundle', { context_id: fork.id, path });
  const imported = await call('context_import', { path });
  assert.deepEqual((await call('context_get', imported)).origin, { kind: 'fork', name: 'tiny' });
  await call('context_export_bundle', { context_id: first.context_id, path: join(root, 'plain.rzwebprj') });
  const plain = await call('context_import', { path: join(root, 'plain.rzwebprj') });
  assert.deepEqual((await call('context_get', plain)).origin, { kind: 'import', name: 'plain.rzwebprj' });
});

test('a new project tells what its file is and how it was opened', { skip }, async t => {
  const { call, root } = await workspace(t);
  const plain = await call('context_create', { path: at('tiny') });
  assert.equal(plain.opened_as, undefined);
  const { maps, mapCount, resources, ...facts } = plain.detected;
  assert.deepEqual(facts, {
    format: 'elf64', machine: 'AMD x86-64 architecture', arch: 'x86', cpu: 'x86', bits: 64, bigEndian: false, os: 'linux', base: '0x400000',
    entries: [{ address: '0x401020', type: 'program' }, { address: '0x401100', type: 'init' }, { address: '0x4010d0', type: 'fini' }], entryCount: 3, damage: null,
  });
  assert.equal(maps.length, mapCount);
  assert.ok(maps.some(map => map.from === '0x401000' && map.permissions === 'r-x'));
  assert.deepEqual([resources.conventions, resources.syscalls, resources.types, resources.prototypes, resources.pseudocode], [later ? 7 : 5, 363, 137, 526, true]);

  const raw = await call('context_create', { path: at('tiny'), target: { arch: 'arm', bits: 16, bigEndian: false, cpu: 'cortexm', base: 0x8000 } });
  assert.deepEqual(raw.detected, plain.detected);
  assert.deepEqual([raw.opened_as.format, raw.opened_as.arch, raw.opened_as.cpu, raw.opened_as.bits, raw.opened_as.base, raw.opened_as.entries],
    ['raw', 'arm', 'cortexm', 16, '0x8000', []]);

  const moved = await call('context_create', { path: at('debug-pie'), load_base: '0x500000' });
  assert.deepEqual([moved.detected.base, moved.opened_as.base], ['0x0', '0x500000']);
  assert.equal((await call('list_records', { context_id: moved.context_id, table: 'iej' })).items[0].address, moved.opened_as.entries[0].address);
  const unknown = await call('context_create', { path: at('raw.bin') });
  assert.deepEqual([unknown.detected.format, unknown.detected.base], [null, null]);

  // one file ends inside its header, the other before its section headers.
  const file = await readFile(at('tiny'));
  for (const [name, size] of [['header', 16], ['tail', file.length - 100]]) await writeFile(join(root, name), file.subarray(0, size));
  const cut = await call('context_create', { path: join(root, 'header') });
  assert.deepEqual([cut.detected.format, cut.detected.base, cut.detected.mapCount], [null, null, 1]);
  const { detected } = await call('context_create', { path: join(root, 'tail') });
  assert.equal(detected.damage, 'This file was cut short or its headers are damaged. Missing or incomplete: section headers.');
});

test('a list that is too long keeps no file from being opened', { skip }, async t => {
  const { call, engine } = await workspace(t);
  const complete = engine.commandResult.bind(engine);
  const cut = name => { engine.commandResult = (command, ...rest) => ({ ...complete(command, ...rest), truncated: command === name }); };
  cut('iSj');
  const { detected } = await call('context_create', { path: at('tiny') });
  assert.deepEqual([detected.format, detected.damage], ['elf64', null]);
  cut('omlj');
  const created = await call('context_create', { path: at('tiny') });
  assert.match(created.detected.error, /truncated/);
  engine.commandResult = complete;
  assert.ok((await call('list_records', { context_id: created.context_id, table: 'iSj' })).items.some(({ record }) => record.name === '.text'));
});

test('an oversized project file is refused before it is read', async t => {
  const { call, root } = await workspace(t);
  const path = join(root, 'huge.rzwebprj');
  await writeFile(path, 'RZWEBPRJ');
  await truncate(path, 3 * 2 ** 30);
  const started = performance.now();
  assert.match((await call('context_import', { path }, true)).detail, /MiB/);
  assert.ok(performance.now() - started < 1000);
  await mkdir(join(root, 'folder.rzwebprj'));
  await call('context_import', { path: join(root, 'folder.rzwebprj') }, true);
});

test('raw files open for any architecture and processor of the engine', { skip }, async t => {
  const { call, root } = await workspace(t);
  const path = join(root, 'image.bin');
  await writeFile(path, Buffer.from('27bdffe0afbf001c00000000000000000000000000000000', 'hex'));
  const listing = async target => {
    const { context_id } = await call('context_create', { path, target: { bigEndian: false, base: '0x8000', ...target } });
    return (await call('disasm', { context_id, address: '0x8000', count: 1 })).rows[0];
  };
  assert.match((await listing({ arch: 'mips', bits: 32, bigEndian: true })).text, /addiu\s+sp, sp, -0x20/);
  assert.equal((await listing({ arch: 'arm', bits: 16, cpu: 'cortexm' })).address, '0x8000');
  assert.equal((await listing({ arch: 'avr', bits: 8 })).bytes, '27bd');
  const refused = target => call('context_create', { path, target: { bigEndian: false, base: 0, ...target } }, true);
  assert.match((await refused({ arch: 'nonsense', bits: 32 })).message, /target/i);
  assert.match((await refused({ arch: 'x86', bits: 64, cpu: 'nonsense' })).message, /cpu/i);
});

test('a project file with tags of any length leaves the list of projects readable', { skip, timeout: 120000 }, async t => {
  const { call, root } = await workspace(t, true);
  const { context_id } = await call('context_create', { path: at('functions.elf') });
  const from = join(root, 'tags.rzwebprj');
  await call('context_export_bundle', { context_id, path: from });
  const { binary, rzdb, metadata, name } = await readProject(new Uint8Array(await readFile(from)));
  await writeFile(from, await writeProject(name, binary, rzdb, metadata, encodeExtras({ tags: ['a'.repeat(9 * 2 ** 20), ...Array(40).fill('b')] }, FileBytes.of(binary))));
  const imported = (await call('context_import', { path: from })).context_id;
  const { items } = await call('context_list');
  assert.equal(items.length, 2);
  assert.deepEqual(items.find(({ id }) => id === imported).tags, ['a'.repeat(64), ...Array(31).fill('b')]);
});
