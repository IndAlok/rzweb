import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readFile, readdir, truncate, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { FileBytes } from '../dist/fileBytes.js';
import { readProject } from '../dist/projectBundle.js';
import { decodeExtras } from '../dist/projectExtras.js';
import { workspace } from './client.mjs';
import { withLines } from '../../scripts/many-lines.mjs';
import { missing, needs } from './needs.mjs';

const { RZWEB_FIXTURES: fixtures, RZWEB_NATIVE, RZWEB_CONTAINERS: containers } = process.env;
const skip = needs('RZWEB_WASM_DIR', 'RZWEB_FIXTURES', 'RZWEB_CONTAINERS');
const stripped = containers && join(containers, 'shapes-stripped');
const debug = containers && join(containers, 'shapes.debug');

const sample = name => containers && join(containers, name);
const without = name => skip || needs('RZWEB_NATIVE') || missing(sample(name));
const native = (file, ...args) => execFileSync(RZWEB_NATIVE, ['-N', '-qq', '-e', 'scr.color=0', ...args, file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

const reports = ['aflj', 'afvlj @@F', 'ixj', 'tsj', 'avglj'];
const answersOf = engine => reports.map(command => engine.cmd(command).trim());
// native finds a debug file by its place beside the program, a pdb must be named.
async function nativeAnswers(root, program = 'shapes-stripped', file = 'shapes.debug') {
  const folder = join(root, 'native');
  const place = join(folder, file === 'point.dsym' ? program + '.dSYM/Contents/Resources/DWARF/' + program : file);
  await mkdir(dirname(place), { recursive: true });
  await copyFile(sample(program), join(folder, program));
  await copyFile(sample(file), place);
  const marked = reports.flatMap(command => ['-c', 'echo __MARK__', '-c', command]);
  const text = native(join(folder, program), '-c', (file.endsWith('.pdb') ? `idp ${place};` : '') + 'aa;aaa', ...marked);
  return text.split('__MARK__').slice(1).map(part => part.trim());
}

test('a project lists files, stores each once and gives them back', { skip, timeout: 300000 }, async t => {
  const { call, store, root } = await workspace(t, true);
  const text = join(root, 'util.c');
  await writeFile(text, 'int main;\n');
  const ctx = await call('context_create', { path: join(fixtures, 'dwarf4') });
  const on = { context_id: ctx.context_id };
  assert.equal((await call('project_files', on)).total, 0);
  const { file, revision_id } = await call('attach_file', { ...on, path: text, as: 'src\\a/../util.c' });
  assert.deepEqual([file.path, file.role, file.size], ['src/util.c', 'other', 10]);
  assert.equal((await call('attach_file', { ...on, path: join(fixtures, 'libmaths.so'), role: 'library' })).file.role, 'library');
  await call('attach_file', { ...on, path: text, as: 'copy.c', role: 'source' });
  const list = await call('project_files', on);
  assert.deepEqual(list.items.map(({ path, role, stored }) => [path, role, stored]),
    [['src/util.c', 'other', true], ['libmaths.so', 'library', true], ['copy.c', 'source', true]]);
  assert.equal((await call('project_files', { ...on, role: 'source' })).total, 1);
  const about = await call('context_get', on);
  assert.equal(about.log.items[0].text, 'Source file copy.c attached');
  // the list can be long, so only project_files repeats it.
  for (const answer of [about, await call('context_list'), await call('context_checkpoint', on), await call('context_update', { ...on, notes: 'n' })]) {
    assert.ok(!JSON.stringify(answer).includes(file.sha256));
  }
  const stored = await readdir(join(root, 'artifacts'));
  assert.equal(stored.length, 6);
  assert.equal((await store.usage()).originals, (await readFile(join(fixtures, 'dwarf4'))).length + (await readFile(join(fixtures, 'libmaths.so'))).length + 10);

  await writeFile(join(root, 'empty.h'), '');
  await call('attach_file', { ...on, path: join(root, 'empty.h') });
  assert.deepEqual((await call('project_files', { ...on, query: 'empty' })).items.map(({ size, stored }) => [size, stored]), [[0, true]]);

  assert.equal((await call('detach_file', { ...on, path: 'libmaths.so' })).removed.path, 'libmaths.so');
  assert.equal((await call('detach_file', { ...on, path: 'libmaths.so' }, true)).code, 'not-found');
  assert.equal((await call('attach_file', { ...on, path: text, as: '..' }, true)).code, 'invalid-path');
  assert.equal((await call('attach_file', { ...on, path: root }, true)).code, 'invalid-path');

  assert.ok(!JSON.stringify(await call('context_restore_revision', { ...on, revision_id })).includes(file.sha256));
  await call('context_close', on);
  assert.deepEqual((await call('project_files', on)).items.map(({ path }) => path), ['src/util.c']);
  const fork = await call('context_fork', on);
  await call('context_delete', { ...on, name: (await call('context_get', on)).name });
  assert.equal((await readdir(join(root, 'artifacts'))).length, 4);
  assert.deepEqual((await call('project_files', { context_id: fork.id })).items.map(({ path, stored }) => [path, stored]), [['src/util.c', true]]);
});

test('a debug file gives the names, variables and lines of native rizin', { skip: skip || needs('RZWEB_NATIVE'), timeout: 300000 }, async t => {
  const { call, engine, root } = await workspace(t, true);
  const expected = await nativeAnswers(root);
  const { context_id } = await call('context_create', { path: stripped });
  const on = { context_id };
  const wrong = await call('attach_file', { ...on, path: join(containers, 'other.debug'), role: 'debug' }, true);
  assert.equal(wrong.code, 'invalid-debug-file');
  assert.match(wrong.detail, /build ID/);
  assert.equal((await call('project_files', on)).total, 0);
  const other = await call('attach_file', { ...on, path: join(containers, 'other.debug') });
  assert.equal(other.file.role, 'other');
  assert.equal(other.note, 'other.debug is not used as a debug file. The GNU build ID differs from the original binary.');
  await call('detach_file', { ...on, path: 'other.debug' });
  const cut = join(root, 'cut.debug');
  await writeFile(cut, (await readFile(debug)).subarray(0, 5000));
  const damaged = await call('attach_file', { ...on, path: cut });
  assert.deepEqual([damaged.file.role, damaged.note], ['other', 'cut.debug is not used as a debug file. ' + (await call('attach_file', { ...on, path: cut, role: 'debug' }, true)).detail.replace('Error: ', '')]);
  assert.match(damaged.note, /exceeds file length\.$/);
  await call('detach_file', { ...on, path: 'cut.debug' });
  const { file, note } = await call('attach_file', { ...on, path: debug });
  assert.equal(note, undefined);
  assert.deepEqual([file.path, file.role, file.late], ['shapes.debug', 'debug', undefined]);
  assert.equal(engine.cmd('ixj').trim(), expected[2]);
  await call('context_close', on);
  await call('analysis_start', { ...on, depth: 2 });
  assert.deepEqual(answersOf(engine), expected);
  await call('context_close', on);
  await call('list_functions', on);
  const [functions, , lines] = answersOf(engine);
  assert.deepEqual([functions, lines], [expected[0], expected[2]]);
  const fork = await call('context_fork', on);
  await call('list_functions', { context_id: fork.id });
  assert.equal(engine.cmd('ixj').trim(), expected[2]);
  await call('detach_file', { context_id: fork.id, path: 'shapes.debug' });
  assert.match(engine.cmd('ixj'), /^No source info/);
  await call('list_functions', on);
  assert.equal(engine.cmd('ixj').trim(), expected[2]);

  const early = { context_id: (await call('context_create', { path: stripped })).context_id };
  const address = engine.cmd('s').trim();
  await call('set_comment', { ...early, address, text: 'first' });
  assert.equal((await call('attach_file', { ...early, path: debug })).file.late, true);
  const { context_id: next } = await call('context_start_again', early);
  assert.equal((await call('project_files', { context_id: next })).items[0].late, undefined);
  await call('analysis_start', { context_id: next, depth: 2 });
  assert.deepEqual(answersOf(engine), expected);
  assert.equal(engine.cmd('CC. @ ' + address).trim(), 'first');
});

test('a debug file with more lines than a project keeps is read from its bytes', { skip, timeout: 300000 }, async t => {
  const { call, root } = await workspace(t, true);
  const [program, lines] = withLines(150_000);
  await writeFile(join(root, 'many'), program);
  await writeFile(join(root, 'many.debug'), lines);
  const on = { context_id: (await call('context_create', { path: join(root, 'many') })).context_id };
  assert.equal((await call('attach_file', { ...on, path: join(root, 'many.debug') })).file.role, 'debug');
  const last = { ...on, offset: 149_999, limit: 1 };
  const read = async () => {
    const { total, items: [row] } = await call('debug_companion_records', last);
    assert.deepEqual([total, row.file, row.line, row.addr], [150_001, 'many.c', 150_001, 0x1000 + 150_000]);
  };
  await read();
  const listed = await call('list_records', { ...last, table: 'ixj' });
  assert.deepEqual([listed.total, listed.items[0].record.line], [150_001, 150_001]);
  await call('context_checkpoint', on);
  await call('context_close', on);
  await read();
  const [light, full] = [join(root, 'light.rzwebprj'), join(root, 'full.rzwebprj')];
  await call('context_export_bundle', { ...on, path: light });
  await call('context_export_bundle', { ...on, path: full, attached: true });
  await call('context_delete', { ...on, name: 'many' });
  on.context_id = last.context_id = (await call('context_import', { path: light })).context_id;
  assert.match((await call('debug_companion_records', on, true)).message, /^The bytes of many\.debug are not stored here\. Call attach_file/);
  assert.equal((await call('attach_file', { ...on, path: join(root, 'many.debug') })).found_again, true);
  await read();
  await call('context_delete', { ...on, name: (await call('context_get', on)).name });
  last.context_id = (await call('context_import', { path: full })).context_id;
  await read();
});

test('a debug file has no limit for its size', { skip, timeout: 300000 }, async t => {
  const { call, engine, root } = await workspace(t, true);
  const large = join(root, 'large.debug');
  await copyFile(debug, large);
  await truncate(large, 101 * 2 ** 20);
  const on = { context_id: (await call('context_create', { path: stripped })).context_id };
  const { items } = await call('debug_companion_records', { ...on, path: debug });
  assert.deepEqual((await call('debug_companion_records', { ...on, path: large })).items, items);
  assert.equal((await call('attach_file', { ...on, path: large })).file.role, 'debug');
  await call('context_close', on);
  await call('list_functions', on);
  assert.deepEqual(engine.cmdj('ixj').map(({ addr }) => addr), items.map(({ addr }) => addr));
  const { code, message } = await call('context_export_bundle', { ...on, path: join(root, 'x.rzwebprj'), attached: true }, true);
  assert.deepEqual([code, message], ['too-large', 'The attached files have 101 MiB together. A project file can hold 100 MiB of them.']);
  await call('context_export_bundle', { ...on, path: join(root, 'x.rzwebprj') });

  await writeFile(join(root, 'other'), '');
  await truncate(join(root, 'other'), 101 * 2 ** 20);
  for (const role of [undefined, 'library']) assert.match((await call('attach_file', { ...on, path: join(root, 'other'), role }, true)).message, /^Choose a file up to 100 MiB\./);
});

for (const [program, file, lines] of [['point.exe', 'point.pdb', 0], ['point.macho', 'point.dsym', 10]]) {
  test(`${program} takes the names and types of ${file} like native rizin`, { skip: without(file), timeout: 300000 }, async t => {
    const { call, engine, root } = await workspace(t, true);
    const expected = await nativeAnswers(root, program, file);
    const on = { context_id: (await call('context_create', { path: sample(program) })).context_id };
    const wrong = await call('attach_file', { ...on, path: debug, role: 'debug' }, true);
    assert.equal(wrong.code, 'invalid-debug-file');
    assert.equal((await call('attach_file', { ...on, path: sample(file) })).file.role, 'debug');
    await call('analysis_start', { ...on, depth: 2 });
    assert.deepEqual(answersOf(engine), expected);
    const records = table => call('debug_companion_records', { ...on, table });
    const { items, identity } = await records('isj');
    assert.deepEqual(items.map(({ name }) => name.replace(/^_/, '')).slice(0, 2), ['area', 'main']);
    assert.equal(BigInt(items[0].vaddr), BigInt(JSON.parse(expected[0])[0].offset));
    assert.match(identity.source, file.endsWith('.pdb') ? /^PDB GUID/ : /^Mach-O UUID/);
    assert.equal((await records('ixj')).total, lines);
  });
}

test('a project travels with the list of its files, and with their bytes on request', { skip, timeout: 300000 }, async t => {
  const { call, engine, root } = await workspace(t, true);
  const { context_id } = await call('context_create', { path: stripped });
  await call('attach_file', { context_id, path: debug });
  const lines = await call('debug_companion_records', { context_id });
  assert.equal(lines.role, 'debug');
  assert.equal(lines.items[0].file, '/fixture/shapes.c');
  const [light, full] = [join(root, 'light.rzwebprj'), join(root, 'full.rzwebprj')];
  assert.equal((await call('context_export_bundle', { context_id, path: light })).missing_files, undefined);
  assert.deepEqual((await call('context_export_bundle', { context_id, path: full, attached: true })).missing_files, []);
  assert.equal((await call('context_export_bundle', { context_id, path: join(root, 'x.rzdb'), format: 'raw', attached: true }, true)).code, 'invalid-argument');
  const extrasOf = async path => {
    const project = await readProject(new Uint8Array(await readFile(path)));
    return decodeExtras(project, FileBytes.of(project.binary));
  };
  assert.equal((await extrasOf(light)).attached, undefined);
  assert.deepEqual((await extrasOf(full)).attached.map(({ data }) => data), [new Uint8Array(await readFile(debug))]);

  const moved = { context_id: (await call('context_create', { path: stripped, load_base: '0x700000' })).context_id };
  const rows = (await call('debug_companion_records', { ...moved, path: debug })).items;
  assert.deepEqual(rows.map(({ addr }) => addr - 0x700000), lines.items.map(({ addr }) => addr - Number(engine.ownBase)));
  const code = (await call('list_records', { ...moved, table: 'iSj', query: '.text' })).items[0].record;
  assert.ok(rows[0].addr >= code.vaddr && rows[0].addr < code.vaddr + code.size);
  await call('attach_file', { ...moved, path: debug });
  assert.deepEqual(engine.cmdj('ixj').map(({ addr }) => addr), rows.map(({ addr }) => addr));

  await call('context_delete', { context_id, name: 'shapes-stripped' });
  const { context_id: shared } = await call('context_import', { path: light });
  assert.equal((await call('project_files', { context_id: shared })).items[0].stored, true);
  for (const id of [shared, moved.context_id]) await call('context_delete', { context_id: id, name: (await call('context_get', { context_id: id })).name });
  const without = await call('context_import', { path: light });
  assert.deepEqual((await call('project_files', without)).items.map(({ path, stored }) => [path, stored]), [['shapes.debug', false]]);
  assert.deepEqual((await call('debug_companion_records', without)).items, lines.items);
  assert.match(engine.cmd('ixj'), /^No source info/);
  assert.deepEqual((await call('context_export_bundle', { ...without, path: join(root, 'again.rzwebprj'), attached: true })).missing_files, ['shapes.debug']);
  assert.deepEqual((await extrasOf(join(root, 'again.rzwebprj'))).debug, (await extrasOf(light)).debug);
  assert.equal((await call('attach_file', { ...without, path: debug })).found_again, true);
  assert.equal((await call('project_files', without)).items[0].stored, true);
  await call('list_functions', without);
  assert.ok(engine.cmdj('ixj').length);
  const complete = await call('context_import', { path: full });
  assert.ok(engine.cmdj('ixj').length);
  assert.equal((await call('project_files', complete)).items[0].stored, true);
});

const paged = async (call, on, table) => (await call('list_records', { ...on, table, limit: 100 })).items.map(({ record }) => record);

test('source files with the same name stay apart, and their text is found below a folder', { skip: without('two-utils'), timeout: 300000 }, async t => {
  const { call, root } = await workspace(t, true);
  const on = { context_id: (await call('context_create', { path: sample('two-utils') })).context_id };
  const lines = await paged(call, on, 'ixj');
  const row = ({ addr, file = '-', line, column = 0 }) => ['0x' + addr.toString(16).padStart(8, '0'), file, line, column].join('\t');
  assert.deepEqual(lines.map(row), native(sample('two-utils'), '-c', 'ix').trim().split('\n'));
  assert.deepEqual(await paged(call, on, 'ixfj'), ['/build/main.c', '/build/net/util.c', '/build/ui/util.c']);

  const at = file => '0x' + lines.find(line => line.file === file && line.line === 2).addr.toString(16);
  const [net, ui] = [at('/build/net/util.c'), at('/build/ui/util.c')];
  assert.deepEqual((await call('describe_location', { ...on, kind: 'instruction', address: ui })).source, { file: '/build/ui/util.c', line: 2 });
  const src = join(root, 'src');
  for (const folder of ['net', 'ui']) {
    await mkdir(join(src, folder), { recursive: true });
    await writeFile(join(src, folder, 'util.c'), `${folder} one\n${folder} two\n${folder} three\n`);
  }
  const text = await call('source_lines', { ...on, address: ui, root: src, radius: 1 });
  assert.deepEqual([text.path, text.name_only, text.lines.map(line => line.text)], [join(src, 'ui', 'util.c'), undefined, ['ui one', 'ui two', 'ui three']]);
  assert.equal((await call('source_lines', { ...on, address: net, root: join(src, 'net') })).name_only, true);
  assert.equal((await call('source_lines', { ...on, address: '0x401110', root: src }, true)).code, 'not-found');
  assert.equal((await call('source_lines', { ...on, address: '0x10' }, true)).code, 'not-found');

  assert.equal((await call('source_lines', { ...on, address: net }, true)).code, 'not-found');
  await call('attach_file', { ...on, path: join(src, 'net', 'util.c'), as: '/build/net/util.c', role: 'source' });
  assert.equal((await call('source_lines', { ...on, address: net })).lines[1].text, 'net two');
  assert.equal((await call('source_lines', { ...on, address: ui }, true)).code, 'not-found');
});

test('a project starts again at another base with its files and notes', { skip: skip || needs('RZWEB_NATIVE'), timeout: 300000 }, async t => {
  const { call, engine, root } = await workspace(t, true);
  const file = join(fixtures, 'debug-pie');
  const own = { context_id: (await call('context_create', { path: file })).context_id };
  await call('analysis_start', { ...own, depth: 2 });
  const { items } = await call('list_functions', { ...own, query: 'sum', limit: 1 });
  const { address } = items[0];
  await call('set_comment', { ...own, address, text: 'adds up' });
  await call('rename_function', { ...own, address, name: 'add_up' });
  await call('attach_file', { ...own, path: file, as: 'copy' });

  const base = 0x500000n;
  const moved = '0x' + (BigInt(address) - BigInt(engine.ownBase) + base).toString(16);
  const again = await call('context_start_again', { ...own, load_base: '0x500000' });
  assert.deepEqual([again.placed, again.waiting], [0, 2]);
  const on = { context_id: again.context_id };
  const fork = await call('context_fork', on);
  const copy = { context_id: fork.id };
  for (const answer of [fork, await call('context_get', on), await call('context_list')]) assert.ok(!JSON.stringify(answer).includes('adds up'));
  await call('context_close', on);
  await call('analysis_start', { ...on, depth: 2 });
  const check = async context => {
    await call('list_functions', context);
    assert.equal(engine.cmd('CC. @ ' + moved).trim(), 'adds up');
    const [bytes, functions] = native(file, '-B', '0x500000', '-c', `aa;aaa;p8 32 @ ${moved};echo;aflj`).trim().split('\n\n');
    assert.equal(engine.cmd('p8 32 @ ' + moved).trim(), bytes);
    const settled = rows => rows.map(({ offset, size, nbbs, name }) => [offset, size, nbbs, '0x' + offset.toString(16) === moved ? 'add_up' : name.replace(/^(?:dbg|sym)\./, '')]);
    assert.deepEqual(settled(engine.cmdj('aflj')), settled(JSON.parse(functions)));
    assert.deepEqual((await call('project_files', context)).items.map(item => item.path), ['copy']);
  };
  await check(on);
  assert.match((await call('context_get', on)).log.items.map(line => line.text).join('\n'), /^2 notes taken over from the earlier project$/m);
  await call('context_close', on);
  await check(on);
  const bundle = join(root, 'moved.rzwebprj');
  await call('context_export_bundle', { ...on, path: bundle, attached: true });
  await check({ context_id: (await call('context_import', { path: bundle })).context_id });
  // the copy waits for the same notes, also when a limit ends its analysis between two stages.
  await call('context_get', copy);
  await call('list_functions', copy);
  const { stopRequested, saveRzdb } = engine;
  engine.saveRzdb = function () {
    const saved = saveRzdb.call(this);
    if (engine.record.runs.aa) engine.stopRequested = () => true;
    return saved;
  };
  const { phases, cancelled } = await call('analysis_start', { ...copy, depth: 2 });
  Object.assign(engine, { stopRequested, saveRzdb });
  assert.deepEqual([phases, cancelled], [['aa'], true]);
  assert.doesNotMatch(JSON.stringify((await call('context_get', copy)).log), /taken over/);
  await call('analysis_start', { ...copy, depth: 2 });
  await check(copy);
  assert.equal((await call('context_start_again', { ...own, load_base: '0x1', target: { arch: 'x86', bits: 64, bigEndian: false, base: 0 } }, true)).code, 'invalid-base');
});

test('an import is followed into the linked library, and not into another file with its name', { skip: without('greeter'), timeout: 300000 }, async t => {
  const { call, root } = await workspace(t, true);
  const on = { context_id: (await call('context_create', { path: sample('greeter') })).context_id };
  const library = await call('context_create', { path: sample('libgreet.so') });
  const false_friend = join(root, 'libgreet.so');
  await copyFile(join(fixtures, 'libexample.so'), false_friend);
  const other = await call('context_create', { path: false_friend });
  const greet = async () => (await call('list_records', { ...on, table: 'iij', query: 'greet' })).items[0].found_in;
  assert.equal(await greet(), undefined);

  assert.equal((await call('link_library', { ...on, library: 'libnone.so', project_id: library.context_id }, true)).code, 'not-found');
  await call('link_library', { ...on, library: 'libgreet.so', project_id: other.context_id });
  assert.equal(await greet(), undefined);
  await call('link_library', { ...on, library: 'libgreet.so', project_id: library.context_id });
  const found = await greet();
  const exported = JSON.parse(native(sample('libgreet.so'), '-c', 'iEj')).find(({ name }) => name === 'greet');
  assert.deepEqual([found.project_id, BigInt(found.address)], [library.context_id, BigInt(exported.vaddr)]);
  const { linked } = (await call('list_records', { ...on, table: 'ilj', query: 'libgreet' })).items[0];
  assert.equal(linked.project_id, library.context_id);

  const moved = await call('context_start_again', { context_id: library.context_id, load_base: '0x700000' });
  await call('link_library', { ...on, library: 'libgreet.so', project_id: moved.context_id });
  assert.equal(BigInt((await greet()).address), BigInt(exported.vaddr) + 0x700000n);
  await call('detach_file', { ...on, path: 'libgreet.so' });
  assert.equal(await greet(), undefined);
});

test('a program is not its own library, and two that need each other are linked both ways', { skip: without('greeter'), timeout: 300000 }, async t => {
  const { call, root } = await workspace(t, true);
  const project = async (name, more) => (await call('context_create', { path: sample(name), ...more })).context_id;
  const greeter = await project('greeter');
  const again = await project('greeter', { name: 'again' });
  const link = (context_id, library, project_id, failure) => call('link_library', { context_id, library, project_id }, failure);
  const itself = 'This is the program itself, not its library libgreet.so. Choose the file of the library.';
  for (const same of [greeter, again]) {
    const { code, message } = await link(greeter, 'libgreet.so', same, true);
    assert.deepEqual([code, message], ['invalid-argument', itself]);
  }
  assert.equal((await call('attach_file', { context_id: greeter, path: sample('greeter'), as: 'libgreet.so', role: 'library' }, true)).message, itself);

  const bytes = await readFile(sample('greeter'));
  const name = (at, text) => bytes.write(text, at + 1);
  name(bytes.lastIndexOf('\0_init\0'), 'greet');
  name(bytes.indexOf('\0greet\0'), '_fini');
  await writeFile(join(root, 'second'), bytes);
  const { context_id: second } = await call('context_create', { path: join(root, 'second') });
  await link(greeter, 'libgreet.so', second);
  await link(second, 'libgreet.so', greeter);
  const placeOf = symbol => '0x' + JSON.parse(native(sample('greeter'), '-c', 'isj')).find(row => row.name === symbol).vaddr.toString(16);
  const leads = async (context_id, query, project_id, address) => {
    const [{ found_in }] = (await call('list_records', { context_id, table: 'iij', query })).items;
    assert.deepEqual([found_in.project_id, BigInt(found_in.address)], [project_id, BigInt(address)]);
  };
  await leads(greeter, 'greet', second, placeOf('_init'));
  await leads(second, '_fini', greeter, placeOf('_fini'));
  const bundle = join(root, 'second.rzwebprj');
  await call('context_export_bundle', { context_id: second, path: bundle, attached: true });
  const { context_id: copy } = await call('context_import', { path: bundle });
  await leads(copy, '_fini', greeter, placeOf('_fini'));
});

test('a debug file that needs more memory than there is leaves the project as it was', { skip, timeout: 600000 }, async t => {
  const { call, root } = await workspace(t, true);
  const [program, lines] = withLines(30_000_000);
  await writeFile(join(root, 'many'), program);
  await writeFile(join(root, 'many.debug'), lines);
  const on = { context_id: (await call('context_create', { path: join(root, 'many') })).context_id };
  const { code, message } = await call('attach_file', { ...on, path: join(root, 'many.debug') }, true);
  assert.deepEqual([code, message], ['too-large', 'Rizin does not have enough memory here for this debug file. It can use 4 GiB at most. The project is as it was. '
    + 'Rizin installed on a computer can read the file.']);
  assert.equal((await call('project_files', on)).total, 0);
  assert.equal((await call('read_bytes', { ...on, space: 'mapped', address: '0x1000', length: 4 })).hex, '90909090');
});

test('commands read the files of a project, and what they write joins them', { skip, timeout: 300000 }, async t => {
  const { call, root } = await workspace(t, true, true);
  const on = { context_id: (await call('context_create', { path: join(fixtures, 'functions.elf') })).context_id };
  const run = (command, failure) => call('command', { ...on, command }, failure);
  await writeFile(join(root, 'types.h'), 'struct made { int first; };\n');
  await call('attach_file', { ...on, path: join(root, 'types.h'), as: 'include/types.h' });
  assert.equal((await run('to include/types.h')).status, 'ok');
  assert.equal((await run('ts made')).output.trim(), 'pf "d4 first"');
  assert.deepEqual((await run('echo hello > note.txt')).written, ['note.txt']);
  // emscripten looks up a folder's entries as object properties.
  assert.deepEqual((await run('echo hello > hasOwnProperty')).written, ['hasOwnProperty']);
  await run('rm hasOwnProperty');
  await call('context_close', on);
  assert.equal((await run('cat note.txt')).output.trim(), 'hello');
  assert.deepEqual((await call('project_files', on)).items.map(({ path, stored }) => [path, stored]), [['include/types.h', true], ['note.txt', true]]);
  await run('rm note.txt');
  assert.equal((await call('project_files', on)).total, 1);
});

test('a project stays readable whatever name a command gives a file', { skip, timeout: 300000 }, async t => {
  const { call } = await workspace(t, true, true);
  const on = { context_id: (await call('context_create', { path: join(fixtures, 'functions.elf') })).context_id };
  const run = (command, failure) => call('command', { ...on, command }, failure);
  const listed = async () => (await call('project_files', on)).items.map(({ path }) => path);
  const unnamed = await run('f kept_flag @ 0x400203; echo x > "\u202e"', true);
  assert.equal(unnamed.message, '\ufffd was not kept. A file needs a name in the project.');
  const folders = ['a', 'b', 'c', 'd', 'e'].map(letter => letter.repeat(210));
  assert.match((await run(folders.map(name => `mkdir ${name}; cd ${name}`).join(';') + '; echo x > deep', true)).message,
    /^deep was not kept\. The path of a file in a project can have up to 1,024 characters\.$/);
  assert.match((await run('cd /files; mkdir s; echo 1 > s/t; echo 2 > "s\\\\t"', true)).message, /was not kept\. Two of these files are called s\/t\./);
  assert.deepEqual(await listed(), ['s/t']);
  await run('rm s/t');
  await call('context_close', on);
  await run('cd /; rm /files', true);
  assert.deepEqual((await run('echo y > /files/z')).written, ['z']);
  await call('context_close', on);
  assert.deepEqual(await listed(), ['z']);
  assert.match((await run('fl')).output, /kept_flag/);
});

test('what a command writes outside of its project does not reach the next one', { skip, timeout: 300000 }, async t => {
  const { call } = await workspace(t, true, true);
  const open = async () => ({ context_id: (await call('context_create', { path: join(fixtures, 'functions.elf') })).context_id });
  const first = await open();
  const run = (command, failure) => call('command', { ...first, command }, failure);
  const data = '/usr/local/share/rizin', places = ['/work', '/tmp', '/home/web_user', '/usr/lib/debug'];
  for (const command of [`rm ${data}/types/functions-libc.sdb`, `echo f+ left @ 0x400203 > ${data}/cons/dark`, `echo x > ${data}/cons/left`, 'echo x > /left']) await run(command, true);
  for (const place of places) await run(`echo x > ${place}/left`);
  const next = await open();
  assert.equal((await call('command', { ...next, command: 'eco dark; fl~left' })).output, '');
  for (const place of places) assert.doesNotMatch((await call('command', { ...next, command: 'ls ' + place })).output, /left/);
});

test('without the right to write, a command leaves no file in the project', { skip, timeout: 300000 }, async t => {
  const { call } = await workspace(t, false, true);
  const on = { context_id: (await call('context_create', { path: join(fixtures, 'functions.elf') })).context_id };
  const { code, written } = await call('command', { ...on, command: 'echo hi > note.txt' }, true);
  assert.deepEqual([code, written], ['not-permitted', undefined]);
  assert.equal((await call('project_files', on)).total, 0);
});
