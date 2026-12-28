import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, symlink, truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { later, workspace } from './client.mjs';
import { needs } from './needs.mjs';

const { RZWEB_FIXTURES: fixtures } = process.env;
const skip = needs('RZWEB_WASM_DIR', 'RZWEB_FIXTURES');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

const word = (...pairs) => Buffer.concat(pairs.map(([size, value]) => {
  const bytes = Buffer.alloc(size);
  bytes.writeUIntLE(value, 0, size);
  return bytes;
}));

function zip(files, { flags = 0 } = {}) {
  const parts = [];
  const directory = [];
  let at = 0;
  for (const [name, data, link] of files) {
    const plain = Buffer.from(name);
    const packed = zlib.deflateRawSync(data);
    const common = word([2, 20], [2, flags], [2, 8], [4, 0], [4, zlib.crc32(data)], [4, packed.length], [4, data.length], [2, plain.length], [2, 0]);
    directory.push(word([4, 0x02014b50], [1, 20], [1, 3]), common, word([2, 0], [2, 0], [2, 0], [4, (link ? 0xa1ff : 0x81a4) * 65536], [4, at]), plain);
    parts.push(word([4, 0x04034b50]), common, plain, packed);
    at += 30 + plain.length + packed.length;
  }
  const list = Buffer.concat(directory);
  return Buffer.concat([...parts, list, word([4, 0x06054b50], [4, 0], [2, files.length], [2, files.length], [4, list.length], [4, at], [2, 0])]);
}

async function sample(root) {
  const tiny = await readFile(join(fixtures, 'tiny'));
  const inside = join(root, 'inside');
  await mkdir(join(inside, 'bin'), { recursive: true });
  await cp(join(fixtures, 'tiny'), join(inside, 'bin', 'tool'));
  await symlink('tool', join(inside, 'bin', 'link'));
  await writeFile(join(inside, 'readme.txt'), 'hello\n');
  const packed = join(root, 'inner.tar.gz');
  // some tar versions read a windows drive letter as a remote host.
  execFileSync('tar', ['-czf', '../inner.tar.gz', '.'], { cwd: inside });
  const path = join(root, 'outer.zip');
  await writeFile(path, zip([
    ['notes/a.txt', Buffer.from('first')], ['notes/b.txt', Buffer.from('second')], ['../../etc/\u202eexe.pdf', Buffer.from('third')],
    ['lib/tiny.so', tiny], ['deep/inner.tar.gz', await readFile(packed)], ['lib/link.so', Buffer.from('tiny.so'), true],
  ]));
  return { path, tiny };
}

test('the files of an archive are listed in pages, programs first, and one of them opens by its name', { skip }, async t => {
  const { root, call } = await workspace(t);
  const { path, tiny } = await sample(root);
  const listed = await call('list_members', { path });
  assert.equal(listed.container, 'Zip');
  assert.deepEqual([listed.total, listed.items[0].name, listed.items[0].program], [6, 'lib/tiny.so', true]);
  assert.match(listed.items[0].type, /^ELF /);
  const names = listed.items.map(({ name }) => name);
  assert.ok(names.includes('../../etc/\ufffdexe.pdf'), names.join());
  assert.deepEqual((await call('list_members', { path, filter: 'NOTES', limit: 1, offset: 1 })).items.map(({ name }) => name), ['notes/b.txt']);
  assert.deepEqual((await call('list_members', { path, programs_only: true })).items.map(({ name }) => name), ['lib/tiny.so']);

  const first = await call('context_create', { path });
  assert.deepEqual([first.context_id, first.members.length, first.total], [undefined, 6, 6]);
  const { context_id } = await call('context_create', { path, member: 'lib/tiny.so' });
  const ctx = await call('context_get', { context_id });
  assert.deepEqual([ctx.name, ctx.artifactHash], ['outer.zip · tiny.so', sha256(tiny)]);
  assert.deepEqual(ctx.origin, { kind: 'member', name: 'outer.zip', hash: sha256(await readFile(path)), path: ['lib/tiny.so'] });
  const again = await call('context_create', { path, member: listed.items[0].index });
  assert.deepEqual(again.existing.map(row => row.context_id), [context_id]);
  assert.equal((await call('context_create', { path, member: 'lib/link.so' })).existing.length, 2);
});

test('a file in an archive in an archive opens by the names of both, and the project remembers the way', { skip }, async t => {
  const { root, call } = await workspace(t);
  const { path, tiny } = await sample(root);
  const inner = await call('list_members', { path, member: 'deep/inner.tar.gz' });
  assert.deepEqual([inner.container, inner.inside], ['Tar', ['deep/inner.tar.gz', 'inner.tar']]);
  assert.equal(inner.items[0].name, './bin/tool');
  const { context_id } = await call('context_create', { path, member: ['deep/inner.tar.gz', './bin/link'] });
  const saved = join(root, 'saved.rzwebprj');
  await call('context_export_bundle', { context_id, path: saved });
  const get = async ({ context_id }) => call('context_get', { context_id });
  const copy = await get(await call('context_import', { path: saved }));
  assert.equal(copy.artifactHash, sha256(tiny));
  assert.deepEqual(copy.origin.path, ['deep/inner.tar.gz', 'inner.tar', './bin/tool']);
  assert.equal((await get(await call('context_create', { path, member: [] }))).artifactHash, sha256(await readFile(path)));
});

test('files inside of unknown bytes are found and open like members', { skip }, async t => {
  const { root, call } = await workspace(t);
  const { path, tiny } = await sample(root);
  const flash = join(root, 'flash.bin');
  await writeFile(flash, Buffer.concat([Buffer.alloc(1000, 7), tiny, Buffer.alloc(333, 9), await readFile(path), Buffer.alloc(70000, 1)]));
  const { detected, unknown } = await call('context_create', { path: flash });
  assert.deepEqual([detected.format, detected.look.kind], [null, undefined]);
  assert.match(unknown, /list_members/);
  const listed = await call('list_members', { path: flash });
  assert.deepEqual(listed.items.map(({ name, size }) => [name.slice(11), size]), [['ELF x86-64', tiny.length], ['Zip', (await readFile(path)).length]]);
  const { context_id } = await call('context_create', { path: flash, member: listed.items[0].name });
  assert.equal((await call('context_get', { context_id })).artifactHash, sha256(tiny));
  const inner = await call('context_create', { path: flash, member: [listed.items[1].name, 'lib/tiny.so'] });
  assert.deepEqual(inner.existing.map(row => row.context_id), [context_id]);
});

test('a file without a header gets proposals, and stays as it is until one of them is taken', { skip }, async t => {
  const { root, call } = await workspace(t);
  const path = join(import.meta.dirname, 'firmware/cortex-m3.bin');
  const { context_id, detected, unknown } = await call('context_create', { path });
  assert.deepEqual([detected.format, detected.base], [null, null]);
  assert.match(unknown, /propose_targets/);
  const { proposals: [first] } = await call('propose_targets', { context_id });
  assert.deepEqual(first.target, { arch: 'arm', bits: 16, bigEndian: false, cpu: 'cortexm', base: '0x8000000', entry: '0x80002b8' });
  assert.equal(first.sure, 'very likely');
  assert.match(first.reasons[0], /vector table/);
  assert.equal((await call('context_get', { context_id })).target, undefined);
  assert.equal((await call('read_bytes', { context_id, address: '0x4', length: 4, space: 'mapped' })).hex, 'b9020008');

  const opened = await call('context_create', { path, target: first.target });
  await call('analysis_start', { context_id: opened.context_id, depth: 1 });
  assert.deepEqual((await call('list_functions', { context_id: opened.context_id })).items.map(row => row.address), ['0x80002b8']);

  const notes = join(root, 'notes.txt');
  await writeFile(notes, 'nothing but words. '.repeat(500));
  const none = await call('propose_targets', { context_id: (await call('context_create', { path: notes })).context_id });
  assert.deepEqual(none.proposals, []);
  assert.match(none.note, /Text.* not tried/);
  const wave = join(root, 'wave.raw');
  await writeFile(wave, Uint8Array.from({ length: 20000 }, (_, i) => 128 + 60 * Math.sin(i / 9)));
  assert.match((await call('propose_targets', { context_id: (await call('context_create', { path: wave })).context_id })).note, /No processor that Rizin knows/);
  const program = await call('context_create', { path: join(fixtures, 'tiny') });
  assert.match((await call('propose_targets', { context_id: program.context_id })).note, /ELF.* not tried/);
});

test('a client can ask what can be opened', { skip }, async t => {
  const { call } = await workspace(t);
  const all = await call('list_formats');
  assert.ok(all.file_formats.some(({ id }) => id === 'elf64'));
  assert.deepEqual((await call('list_formats', { filter: 'thumb' })).processors, []);
  const { processors, containers } = await call('list_formats', { filter: 'Android' });
  assert.deepEqual(processors.map(({ arch }) => arch), ['dalvik']);
  assert.ok(containers.some(({ endings }) => endings.includes('boot.img')));
});

test('what cannot be opened says why', { skip }, async t => {
  const { root, call } = await workspace(t);
  const { path } = await sample(root);
  assert.match((await call('context_create', { path, member: 'nothing' }, true)).message, /no file named nothing/);
  assert.match((await call('list_members', { path, member: 'notes/a.txt' }, true)).message, /No files were found inside/);
  assert.equal((await call('list_members', { path: join(fixtures, 'tiny') }, true)).code, 'unsupported');

  const locked = join(root, 'locked.zip');
  await writeFile(locked, zip([['secret', Buffer.from('x')]], { flags: 1 }));
  assert.equal((await call('list_members', { path: locked })).items[0].closed, 'It is encrypted.');
  assert.match((await call('context_create', { path: locked, member: 0 }, true)).message, /secret can't be opened. It is encrypted/);

  const nothing = join(root, 'nothing.gz');
  await writeFile(nothing, zlib.gzipSync(''));
  assert.match((await call('context_create', { path: nothing }, true)).message, /An empty file cannot be opened/);

  await truncate(path, 4000);
  const damaged = await call('context_create', { path }, true);
  assert.equal(damaged.code, 'open-failed');
  assert.match(damaged.message, /cut off.*empty list/);
  assert.ok((await call('context_create', { path, member: [] })).context_id);
});

const record = (type, address, data) => {
  const all = [data.length, address >> 8, address & 255, type, ...data];
  return ':' + Buffer.from([...all, -all.reduce((a, b) => a + b, 0) & 255]).toString('hex').toUpperCase() + '\r\n';
};

test('firmware text opens at its addresses, and an edited one is written in its own form again', { skip }, async t => {
  const { root, call } = await workspace(t, true, true);
  const path = join(root, 'board.hex');
  const code = Buffer.from('00b500bf00bf00bd'.repeat(6), 'hex');
  const lines = [record(4, 0, [8, 0]), record(0, 0x1000, code.subarray(0, 16)), record(0, 0x1010, code.subarray(16, 32)), record(0, 0x4000, code.subarray(32)),
    record(5, 0, [8, 0, 0x10, 9]), record(1, 0, [])];
  await writeFile(path, lines.join(''));

  const refused = await call('context_create', { path }, true);
  assert.equal(refused.code, 'invalid-argument');
  assert.deepEqual(refused.detail, { base: 0x08001000, regions: 2, entry: 0x08001009 });
  const { context_id } = await call('context_create', { path, target: { arch: 'arm', bits: 16, bigEndian: false } });
  const ctx = await call('context_get', { context_id });
  assert.deepEqual([ctx.name, ctx.fileSize, ctx.target.regions.length, ctx.origin.path], ['board.hex', 48, 2, ['board.bin']]);
  assert.equal((await call('read_bytes', { context_id, address: '0x8004000', length: 16, space: 'mapped' })).hex, code.subarray(32).toString('hex'));
  assert.match((await call('command', { context_id, command: 's' })).output, /0x0*8001008/);
  await call('analysis_start', { context_id, depth: 1 });
  assert.deepEqual((await call('list_functions', { context_id })).items.map(row => row.address), ['0x8001008']);

  const same = join(root, 'same.hex');
  await call('context_export_bundle', { context_id, path: same, format: 'text' });
  assert.equal(await readFile(same, 'latin1'), lines.join(''));
  await call('command', { context_id, command: 'wx ff @ 0x8001012' });
  const saved = join(root, 'saved.rzwebprj');
  await call('context_export_bundle', { context_id, path: saved });
  const copy = await call('context_import', { path: saved });
  const edited = join(root, 'edited.hex');
  await call('context_export_bundle', { context_id: copy.context_id, path: edited, format: 'text' });
  const now = (await readFile(edited, 'latin1')).split(/(?<=\n)/);
  assert.deepEqual(now.map((line, i) => line === lines[i]), [true, true, false, true, true, true]);
  const other = Buffer.from(code.subarray(16, 32));
  other[2] = 0xff;
  assert.equal(now[2], record(0, 0x1010, other));
  const program = await call('context_create', { path: join(fixtures, 'tiny') });
  assert.equal((await call('context_export_bundle', { context_id: program.context_id, path: same + '.hex', format: 'text' }, true)).code, 'unsupported');

  const update = join(root, 'update.zip');
  await writeFile(update, zip([['fw/board.hex', Buffer.from(lines.join(''))]]));
  const inside = { path: update, member: 'fw/board.hex' };
  assert.deepEqual((await call('context_create', inside, true)).detail, refused.detail);
  const packed = await call('context_create', { ...inside, target: { arch: 'arm', bits: 16, bigEndian: false } });
  const { name, fileSize, target, origin } = await call('context_get', { context_id: packed.context_id });
  assert.deepEqual([name, fileSize, target.regions.length, origin.path], ['update.zip · board.hex', 48, 2, ['fw/board.hex', 'board.bin']]);
});

test('a packed file in an archive stands for the one inside, with a target too', { skip }, async t => {
  const { root, call } = await workspace(t, true, true);
  const path = join(root, 'packs.zip');
  const tiny = await readFile(join(fixtures, 'tiny'));
  const packed = zlib.gzipSync(tiny);
  const damaged = Buffer.from(packed);
  damaged[damaged.length - 6] ^= 1;
  await writeFile(path, zip([['bin/tiny.gz', packed], ['bin/twice.gz', zlib.gzipSync(packed)], ['bin/bad.gz', damaged]]));
  const target = { arch: 'x86', bits: 64, bigEndian: false };
  const made = async wanted => {
    const { context_id } = await call('context_create', wanted);
    const { name, fileSize, origin } = await call('context_get', { context_id });
    return [name, fileSize, origin?.path];
  };
  assert.deepEqual(await made({ path, member: 'bin/tiny.gz' }), ['packs.zip · tiny.gz', tiny.length, ['bin/tiny.gz', 'tiny']]);
  assert.deepEqual(await made({ path, member: 'bin/tiny.gz', target }), ['packs.zip · tiny.gz', tiny.length, ['bin/tiny.gz', 'tiny']]);
  assert.deepEqual((await made({ path, member: 'bin/twice.gz' })).slice(0, 2), ['packs.zip · twice.gz', tiny.length]);
  const error = await call('context_create', { path, member: 'bin/bad.gz' }, true);
  assert.deepEqual([error.code, /damaged/.test(error.message)], ['open-failed', true]);

  const single = join(root, 'tiny.gz');
  await writeFile(single, packed);
  assert.equal((await made({ path: single, target }))[1], tiny.length);
  assert.equal((await made({ path: single, target, member: [] }))[1], packed.length);
});

test('an archive that takes a lot of memory to read opens when the client agrees', { skip }, async t => {
  const { root, call } = await workspace(t);
  const header = (name, size) => {
    const bytes = Buffer.alloc(512);
    bytes.write(name);
    bytes.write(size.toString(8).padStart(11, '0'), 124);
    bytes.write('ustar\x0000', 257);
    bytes.fill(' ', 148, 156);
    bytes.write(bytes.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0'), 148);
    return bytes;
  };
  // the last header repeats the first one, more than 256 MiB further back.
  const size = 2 ** 28 + 2 ** 20;
  const far = join(root, 'far.tar.zst');
  await writeFile(far, Buffer.concat([Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0, 0x91, 0, 0x20, 0]), header('twice', 0), header('zeros', size), Buffer.alloc((size >> 17) * 4, word([4, 0x100002])),
    word([3, 11 << 3 | 5]), Buffer.from([0, 1, 0x54, 0, 28, 44]), word([5, 2 ** 36 + (size + 1024 + 3 - 2 ** 28) * 256 + 512 - 259])]));
  for (const tool of ['list_members', 'context_create']) {
    const { code, message } = await call(tool, { path: far }, true);
    assert.deepEqual([code, /^This file grows from .* allow_growth/.test(message)], ['too-large', true], message);
  }
  const { items } = await call('list_members', { path: far, allow_growth: true });
  assert.deepEqual(items.map(row => [row.name, row.size]), [['twice', 0], ['zeros', size], ['twice', 0]]);
  assert.equal((await call('context_create', { path: far, allow_growth: true })).total, 3);
});

test('a file that rizin knows by the ending of its name keeps it, in an archive, under another name and in a copy', { skip }, async t => {
  const { root, call } = await workspace(t, true, true);
  const letter = Buffer.from('++++++++[>++++++++<-]>+.\n');
  const modem = Buffer.concat([
    Buffer.from('7f454c46010101000000000000000000', 'hex'), word([2, 2], [2, 164], [4, 1], [4, 0x1000], [4, 52], [4, 0], [4, 0], [2, 52], [2, 32], [2, 1], [2, 40], [2, 0], [2, 0]),
    word([4, 1], [4, 0], [4, 0x1000], [4, 0x1000], [4, 0x120], [4, 0x120], [4, 7 * 2 ** 24], [4, 0x1000]), Buffer.alloc(0xcc),
  ]);
  await writeFile(join(root, 'letter.BF'), letter);
  await writeFile(join(root, 'modem.mdt'), modem);
  await writeFile(join(root, 'plain.txt'), 'nothing but words');
  await writeFile(join(root, 'both.zip'), zip([['a/letter.bf', letter], ['a/modem.mdt', modem]]));
  await writeFile(join(root, 'letter.bf.gz'), zlib.gzipSync(letter));
  const format = async context_id => JSON.parse((await call('command', { context_id, command: 'ij' })).output).core.format;
  const open = async (path, more) => {
    const made = await call('context_create', { path: join(root, path), ...more });
    return [made.context_id, made.detected.format ?? JSON.stringify(made.detected).slice(0, 300)];
  };
  const [first, found] = await open('letter.BF', { name: 'letter' });
  assert.equal(found, 'bf');
  for (const [path, member, right] of [['modem.mdt', undefined, 'mdt'], ['both.zip', 'a/letter.bf', 'bf'], ['both.zip', 'a/modem.mdt', 'mdt'], ['letter.bf.gz', undefined, 'bf']]) {
    assert.equal((await open(path, member && { member }))[1], right, path);
  }
  const { id: copy } = await call('context_fork', { context_id: first, name: 'copy' });
  const { context_id: again } = await call('context_start_again', { context_id: first });
  for (const id of [first, copy, again]) assert.equal(await format(id), 'bf');
  const [plain] = await open('plain.txt', { name: 'plain' });
  await call('context_update', { context_id: plain, name: 'plain.bf' });
  for (const [context_id, right] of [[first, 'bf'], [plain, 'any']]) {
    const path = join(root, right + '.rzwebprj');
    await call('context_export_bundle', { context_id, path });
    assert.equal(await format((await call('context_import', { path })).context_id), right);
  }
});

// kinds.py and formats.py of rzwasi write these files.
test('a file of every format opens as what it is, and a complete one is not called damaged', { skip }, async t => {
  const { root, call } = await workspace(t);
  const samples = join(import.meta.dirname, 'formats');
  const { file_formats } = await call('list_formats');
  const known = new Set(file_formats.map(({ id }) => id.replace('xtr.', '')));
  const names = await readdir(samples);
  const found = {};
  for (const name of names) {
    const { detected } = await call('context_create', { path: join(samples, name), member: [] });
    found[name] = detected.format;
    assert.equal(detected.damage, null, name);
    if (name !== 'fixture.prg') assert.ok(known.has(detected.format), `${name}: ${detected.format}`);
  }
  // rizin 0.10 reads c166 objects with the same loader as other omf files.
  assert.equal(new Set(Object.values(found)).size, names.length - (later ? 1 : 0));
  assert.deepEqual([found['sep.bin'], found['fixture.cart'], found['fixture.md'], found['modem.mdt'], found['fixture.prg']], ['sep64', 'elf', 'smd', 'mdt', null]);

  const cut = join(root, 'cut.dol');
  await writeFile(cut, (await readFile(join(samples, 'fixture.dol'))).subarray(0, 0x110));
  assert.match((await call('context_create', { path: cut })).detected.damage, /^This file was cut short .* \.text0, \.data0\.$/);
});

test('a file that rizin recognizes and cannot load says so, and its bytes stay usable', { skip }, async t => {
  const { root, call } = await workspace(t, false, true);
  const broken = join(root, 'broken.nso');
  await writeFile(broken, Buffer.concat([await readFile(join(import.meta.dirname, 'formats', 'fixture.nso')), Buffer.from('more bytes')]));
  const { context_id, detected, unknown } = await call('context_create', { path: broken });
  assert.equal(detected.format, null);
  assert.match(detected.damage, /^Rizin recognizes this file but could not load it, so only its bytes are open\..*Open a complete copy/);
  assert.equal(unknown, undefined);
  if (process.env.RZWEB_NATIVE) assert.match(spawnSync(process.env.RZWEB_NATIVE, ['-qq', '-c', 'iij', broken], { encoding: 'utf8' }).stderr, /No binary object currently selected/);
  const refused = await call('search_records', { context_id, domain: 'symbols', query: 'a' }, true);
  assert.match(refused.message, /^No program is loaded, only the bytes of the file\. .*Rizin could not load the file: open a complete copy\.$/);
  assert.equal((await call('command', { context_id, command: 'p8 4' })).output, '4e534f30\n');
  await call('analysis_start', { context_id });
  await call('export_report', { context_id, path: join(root, 'findings.json') });
});

test('several files of one name are told apart by their number in every kind of archive', { skip }, async t => {
  const { root, call } = await workspace(t);
  const tiny = await readFile(join(fixtures, 'tiny'));
  const later = Buffer.concat([tiny, Buffer.from('later')]);
  const field = (value, size) => String(value).padEnd(size);
  const ar = Buffer.concat([Buffer.from('!<arch>\n'), ...[tiny, later].flatMap(data => [
    Buffer.from(field('dup.o/', 16) + field(0, 12) + field(0, 6) + field(0, 6) + field(100644, 8) + field(data.length, 10) + '`\n'), data, Buffer.from(data.length % 2 ? '\n' : ''),
  ])]);
  await writeFile(join(root, 'twice.a'), ar);
  for (const [i, data] of [tiny, later].entries()) {
    await writeFile(join(root, 'dup.o'), data);
    execFileSync('tar', [i ? '-rf' : '-cf', 'twice.tar', 'dup.o'], { cwd: root });
  }
  await writeFile(join(root, 'twice.zip'), zip([['dup.o', tiny], ['dup.o', later]]));
  for (const name of ['twice.a', 'twice.tar', 'twice.zip']) {
    const path = join(root, name);
    const refused = await call('context_create', { path, member: 'dup.o' }, true);
    assert.deepEqual([refused.code, refused.message], ['invalid-argument', '2 files are named dup.o. Give the number of the one you mean: 0, 1.'], name);
    for (const [member, data] of [tiny, later].entries()) {
      const { context_id } = await call('context_create', { path, member });
      assert.equal((await call('context_get', { context_id })).artifactHash, sha256(data), name + ' ' + member);
    }
  }
});
