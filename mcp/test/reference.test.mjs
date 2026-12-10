// reference data: lookups of rizin, format descriptions, signatures and packs, compared with the native release.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { crc32 } from 'node:zlib';
import { parseNativeJson } from '../dist/nativeJson.js';
import { elf } from '../../scripts/known-builds.mjs';
import { version, workspace } from './client.mjs';
import { chip } from './chip.mjs';
import { needs } from './needs.mjs';

const { RZWEB_FIXTURES: fixtures, RZWEB_WASM_DIR, RZWEB_NATIVE } = process.env;
const skip = needs('RZWEB_WASM_DIR', 'RZWEB_FIXTURES', 'RZWEB_NATIVE');
const timeout = 300000;
const sample = name => join(fixtures, name);

function native(file, ...commands) {
  const text = execFileSync(RZWEB_NATIVE, ['-N', '-qq', '-e', 'scr.color=0', '-e', 'flirt.sigdb.load.system=false',
    ...commands.flatMap(command => ['-c', 'echo __MARK__', '-c', command]), file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return text.split('__MARK__\n').slice(1);
}

function zip(files) {
  const parts = [];
  const directory = [];
  let at = 0;
  for (const [name, content] of Object.entries(files)) {
    const [path, data] = [Buffer.from(name), Buffer.from(content)];
    const fields = Buffer.alloc(26);
    fields.writeUInt16LE(20, 0);
    fields.writeUInt32LE(crc32(data), 10);
    fields.writeUInt32LE(data.length, 14);
    fields.writeUInt32LE(data.length, 18);
    fields.writeUInt16LE(path.length, 22);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(at, 10);
    directory.push(Buffer.from('PK\x01\x02\x14\0', 'latin1'), fields, tail, path);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), fields, path, data);
    at += 30 + path.length + data.length;
  }
  const entries = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(entries.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, entries, end]);
}

const listed = files => Object.fromEntries(Object.entries(files).map(([name, data]) =>
  [name, { bytes: Buffer.byteLength(data), sha256: createHash('sha256').update(data).digest('hex') }]));
const pack = (files, changes = {}) => zip({
  'manifest.json': JSON.stringify({ format: 'rzweb-data', schema: 1, name: 'authored', version: '1.2', engine: version, license: 'CC0-1.0', files: listed(files), ...changes }),
  ...files,
});

async function signatures(root) {
  const paths = ['own.sig', 'own.pat'].map(name => join(root, name));
  native(sample('optimized'), 'aa', ...paths.map(path => 'Fc ' + path));
  return Promise.all(paths.map(path => readFile(path)));
}
const names = items => items.map(row => [row.name, row.size]);

test('the lookups of a target equal the native ones and are empty where rizin has none', { skip, timeout }, async t => {
  const { call } = await workspace(t);
  for (const file of ['mips.o', 'ppc.o', 'constant.wasm']) {
    const { context_id } = await call('context_create', { path: sample(file) });
    const [calls, registers, words, formats] = native(sample(file), 'aslj', 'arpj', 'aoda', 'Lij');
    const read = async table => {
      const page = await call('list_records', { context_id, table, limit: 250 });
      while (page.items.length < page.total) page.items.push(...(await call('list_records', { context_id, table, limit: 250, offset: page.items.length })).items);
      return page;
    };
    const systemCalls = await read('aslj');
    assert.deepEqual(systemCalls.items.map(row => row.record), parseNativeJson(calls));
    assert.deepEqual((await read('arpj')).items.map(({ record }) => [record.name, record.size, record.bit_offset]),
      parseNativeJson(registers).reg_info.map(row => [row.name, row.size, row.offset]));
    assert.equal((await read('aoda')).total, words.split('\n').filter(Boolean).length);
    assert.equal((await read('Lij')).total, JSON.parse(formats).length);
    assert.ok((await read('Lcj')).items.some(({ record }) => record.name === 'java' && record.commands === 'java'));
    if (file !== 'mips.o') assert.equal(systemCalls.total, 0);
  }
});

test('a format description reads a header like native and leaves the project alone', { skip, timeout }, async t => {
  const { call, engine, root } = await workspace(t, true);
  const on = { context_id: (await call('context_create', { path: sample('tiny') })).context_id };
  const before = engine.cmd('tej;pfn');
  const { sources } = await call('read_format', on);
  assert.deepEqual(sources.map(({ source }) => source), ['elf32', 'elf64', 'mz', 'pe32', 'zip']);
  assert.deepEqual(sources[1].formats.map(({ name }) => name), ['elf_header', 'elf_ident', 'elf_phdr', 'elf_shdr']);

  const [fields, text] = native(sample('tiny'), 'pfo elf64;pf.j elf_header @ 0x400000', 'pf. elf_header @ 0x400000');
  const header = await call('read_format', { ...on, source: 'elf64', name: 'elf_header', address: '0x400000' });
  assert.deepEqual(header.fields, parseNativeJson(fields));
  assert.equal(header.text, text.trimEnd());
  assert.match(header.text, /EM_X86_64/);
  assert.equal(header.size, 64);
  assert.equal(engine.cmd('tej;pfn'), before);

  const failed = async (args, code, message) => {
    const answer = await call('read_format', { ...on, ...args }, true);
    assert.equal(answer.code, code);
    assert.match(answer.message, message);
  };
  await failed({ name: 'elf_header', address: '0x400000' }, 'invalid-argument', /elf32 and elf64/);
  await failed({ name: 'nosuch', address: '0x400000' }, 'not-found', /no format nosuch/);
  await failed({ source: 'dll' }, 'not-found', /elf32, elf64/);
  await failed({ name: 'dos_header' }, 'invalid-argument', /address/);
  await failed({ name: 'dos_header', address: '0x10' }, 'invalid-argument', /readable mappings/);

  const windows = { context_id: (await call('context_create', { path: sample('pe32.exe') })).context_id };
  for (const [source, name, address] of [['mz', 'dos_header', '0x400000'], ['pe32', 'pe_nt_image_headers32', '0x400080']]) {
    const [want] = native(sample('pe32.exe'), `pfo ${source};pf.j ${name} @ ${address}`);
    assert.deepEqual((await call('read_format', { ...windows, name, address })).fields, parseNativeJson(want));
  }

  const own = join(root, 'my formats');
  await writeFile(own, '# start of a file\npfn start "[4]cx1 magic class"\n');
  assert.equal((await call('attach_file', { ...on, path: own })).file.role, 'data');
  const start = await call('read_format', { ...on, name: 'start', address: '0x400000' });
  assert.deepEqual([start.source, start.fields.length], ['my formats', 2]);
  await writeFile(own, 'pfn start "x1 a"\n!ls\n');
  const refused = await call('attach_file', { ...on, path: own, role: 'data' }, true);
  assert.deepEqual([refused.code, /Line 2/.test(refused.message)], ['invalid-pack', true]);
});

test('registers of a microcontroller get their names like native, in one revision that can be taken back', { skip, timeout }, async t => {
  const { call, root } = await workspace(t, true);
  const [firmware, svd] = [join(root, 'firmware.bin'), join(root, 'chip.svd')];
  // ldr r0, [pc, 4]; ldr r1, [r0]; bx lr; nop; .word 0x48000014
  await writeFile(firmware, Buffer.from('0148016870470000140000480000', 'hex'));
  await writeFile(svd, chip);
  const target = { arch: 'arm', bits: 16, bigEndian: false, base: '0x8000000' };
  const on = { context_id: (await call('context_create', { path: firmware, target })).context_id };
  const { file } = await call('attach_file', { ...on, path: svd });
  assert.deepEqual([file.role, file.device, file.registers], ['data', 'CHIP1', undefined]);
  const { currentRevisionId: revision_id } = await call('context_get', on);
  const loaded = await call('load_registers', { ...on, path: 'chip.svd' });
  assert.deepEqual([loaded.changed, loaded.registers, loaded.added, loaded.device, loaded.peripherals], [true, 4, 4, 'CHIP1',
    [{ name: 'PORTA', address: '0x48000000', registers: 2 }, { name: 'PORTB', address: '0x48000400', registers: 2 }]]);
  const flags = async () => (await call('list_records', { ...on, table: 'flj', limit: 250 })).items.map(({ record }) => record).filter(({ name }) => name.startsWith('PORT'));
  const want = parseNativeJson(native(firmware, 'svd ' + svd, 'fs svd', 'flj').at(-1));
  assert.deepEqual((await flags()).map(({ name, size }) => [name, size]).sort(), want.map(({ name, size }) => [name, size]).sort());
  assert.match(JSON.stringify(await call('list_records', { ...on, table: 'CClj' })), /direction of each pin/);
  assert.match((await call('context_get', on)).log.items[0].text, /4 registers of chip\.svd loaded/);
  assert.deepEqual([(await call('load_registers', { ...on, path: 'chip.svd' })).changed, (await call('project_files', on)).items[0].registers], [false, 4]);

  await call('context_close', on);
  assert.match((await call('detach_file', { ...on, path: 'chip.svd' })).note, /^The register names from chip\.svd stay .* before load_registers/);
  assert.equal((await flags()).length, 4);
  await call('context_restore_revision', { ...on, revision_id });
  assert.equal((await flags()).length, 0);

  await writeFile(join(root, 'cut.svd'), chip.slice(0, 500));
  await call('attach_file', { ...on, path: join(root, 'cut.svd') });
  const cut = await call('load_registers', { ...on, path: 'cut.svd' }, true);
  assert.match(cut.message + cut.detail, /cut\.svd ends before its last element is closed/);
  assert.doesNotMatch(JSON.stringify(cut), /work\/data/);
  assert.equal((await flags()).length, 0);
});

test('yara rules search the program like native, in one revision that can be taken back', { skip, timeout }, async t => {
  const { call, root } = await workspace(t, true);
  const file = sample('tiny'), [rules, shared] = [join(root, 'own.yar'), join(root, 'shared.yar')];
  await writeFile(shared, 'rule has_prologue { strings: $code = { 55 48 89 e5 } condition: $code }\n');
  await writeFile(rules, 'include "shared.yar"\nimport "console"\n// rule none\nrule has { strings: $name = "ELF" condition: $name and console.log("size ", filesize) }\nrule whole { condition: true }\n');
  const on = { context_id: (await call('context_create', { path: file })).context_id };
  await call('attach_file', { ...on, path: shared });
  assert.equal((await call('attach_file', { ...on, path: rules })).file.rules, 2);
  const { currentRevisionId: revision_id } = await call('context_get', on);
  const matches = async () => (await call('list_records', { ...on, table: 'yaraMj', limit: 250 })).items.map(({ record }) => [record.name, Number(record.offset), Number(record.size)]).sort();
  const same = (...args) => parseNativeJson(native(file, ...args).at(-1)).map(({ name, offset, size }) => [name, Number(offset), Number(size)]).sort();

  const found = await call('search_yara', { ...on, path: 'own.yar' });
  const want = same('yaral ' + rules, 'yaraMj');
  assert.ok(want.length > 3);
  assert.deepEqual([await matches(), found.match_count, found.changed], [want, want.length, true]);
  assert.deepEqual([...new Set(found.matches.map(({ rule }) => rule))].sort(), ['has', 'has_prologue', 'whole']);
  assert.deepEqual(found.matches.find(({ rule }) => rule === 'has').string, 'name');
  assert.match(found.said, /^size \d+$/);
  assert.match((await call('context_get', on)).log.items[0].text, new RegExp(`Searched with the rules of own\\.yar: ${want.length} matched`));
  assert.equal((await call('project_files', on)).items.find(({ path }) => path === 'own.yar').matched, want.length);
  assert.equal((await call('search_yara', { ...on, path: 'own.yar' })).changed, false);

  const typed = await call('search_yara', { ...on, rules: 'include "shared.yar"' });
  assert.deepEqual([await matches(), typed.path], [same('yaral ' + shared, 'yaraMj'), undefined]);
  assert.deepEqual((await call('project_files', on)).items.map(({ path, matched }) => [path, matched]).sort(), [['own.yar', undefined], ['shared.yar', undefined]]);

  const before = await matches();
  const late = Array.from({ length: 1000 }, (_, i) => `rule slow${i} { strings: $a = /.*a.*/ condition: $a }`).join('\n') + '\nrule late { condition: nowhere }';
  assert.match((await call('search_yara', { ...on, rules: late }, true)).message, /undefined identifier "nowhere"/);
  assert.deepEqual(await matches(), before);
  const wrong = await call('search_yara', { ...on, rules: 'rule a {\n condition: nothing\n}' }, true);
  assert.match(wrong.message, /rules\.yar:2: .*nothing/);
  assert.doesNotMatch(JSON.stringify(wrong), /work\/data/);
  assert.deepEqual(await matches(), before);
  assert.match((await call('search_yara', { ...on, path: 'none.yar' }, true)).message, /no rule file none\.yar/);
  assert.match((await call('search_yara', on, true)).message, /either the path/);

  await call('context_close', on);
  assert.deepEqual(await matches(), before);
  await call('context_restore_revision', { ...on, revision_id });
  assert.deepEqual(await matches(), []);
});

test('signatures name functions like native, in one revision that can be taken back', { skip, timeout }, async t => {
  const { call, root } = await workspace(t, true);
  const [sig, pat] = await signatures(root);
  const on = { context_id: (await call('context_create', { path: sample('stripped') })).context_id };
  const functions = async () => names((await call('list_functions', { ...on, limit: 500 })).items);
  const attached = await call('attach_file', { ...on, path: join(root, 'own.sig') });
  assert.equal(attached.file.role, 'data');
  assert.match(JSON.stringify(await call('apply_signatures', { ...on, path: 'own.sig' }, true)), /Analyze the file first/);

  await call('analysis_start', { ...on, depth: 1 });
  const before = await functions();
  const { currentRevisionId: revision_id } = await call('context_get', on);
  const applied = await call('apply_signatures', { ...on, path: 'own.sig' });
  const want = native(sample('stripped'), 'aa', 'Fs ' + join(root, 'own.sig'), 'aflj')[2];
  assert.deepEqual(await functions(), names(parseNativeJson(want)));
  assert.equal(applied.matched, 4);
  assert.deepEqual(applied.matches.find(row => row.previous.startsWith('fcn.')),
    { address: '0x1080', signature: 'deregister_tm_clones', name: 'flirt.deregister_tm_clones', previous: 'fcn.00001080' });
  assert.equal((await call('project_files', on)).items[0].matched, 4);
  assert.match((await call('context_get', on)).log.items[0].text, /Signatures of own\.sig applied: 4 matched/);
  const again = await call('apply_signatures', { ...on, path: 'own.sig' });
  assert.deepEqual([again.changed, again.matched], [false, 0]);

  await call('context_restore_revision', { ...on, revision_id });
  assert.deepEqual(await functions(), before);
  assert.equal((await call('project_files', on)).items[0].matched, undefined);

  await call('rename_function', { ...on, address: '0x1080', name: 'mine' });
  await call('context_close', on);
  const pattern = join(root, 'text.pat');
  await writeFile(pattern, pat);
  await call('attach_file', { ...on, path: pattern });
  await call('apply_signatures', { ...on, path: 'text.pat' });
  assert.ok((await functions()).some(([name]) => name === 'mine'));
  assert.ok((await functions()).some(([name]) => name === 'flirt.entry0'));

  await writeFile(join(root, 'bad.sig'), 'garbage');
  await call('attach_file', { ...on, path: join(root, 'bad.sig') });
  const kept = await functions();
  const failure = await call('apply_signatures', { ...on, path: 'bad.sig' }, true);
  assert.equal(failure.code, 'invalid-pack');
  assert.match(JSON.stringify(failure), /invalid sig magic/);
  assert.deepEqual(await functions(), kept);
  assert.ok(sig.length);
});

test('names of a debug file give way to signatures like in native, and the answer counts them', { skip: skip || needs('RZWEB_CONTAINERS'), timeout }, async t => {
  const { call, root } = await workspace(t, true);
  const debug = join(process.env.RZWEB_CONTAINERS, 'shapes.debug');
  const program = join(process.env.RZWEB_CONTAINERS, 'shapes-stripped');
  const on = { context_id: (await call('context_create', { path: program })).context_id };
  await call('attach_file', { ...on, path: debug });
  await call('analysis_start', { ...on, depth: 2 });
  const before = (await call('list_functions', { ...on, query: 'dbg.', limit: 500 })).items;
  assert.ok(before.length);
  const { address, size } = before.find(row => row.name === 'dbg.area');
  const code = (await call('read_bytes', { ...on, space: 'mapped', address, length: size })).hex.replaceAll(' ', '');
  const pattern = join(root, 'own.pat');
  await writeFile(pattern, `${code.slice(0, 64).toUpperCase()} 00 0000 ${size.toString(16).padStart(4, '0').toUpperCase()} :0000 area_of_library\n---\n`);
  await call('attach_file', { ...on, path: pattern });
  const { replaced, matches } = await call('apply_signatures', { ...on, path: 'own.pat' });
  assert.deepEqual([replaced, matches.map(row => [row.name, row.previous])], [1, [['flirt.area_of_library', 'dbg.area']]]);
});

test('a pack is checked against its manifest and applies what fits the file', { skip, timeout }, async t => {
  const { call, root } = await workspace(t, true);
  const [sig] = await signatures(root);
  const on = { context_id: (await call('context_create', { path: sample('stripped') })).context_id };
  await call('analysis_start', { ...on, depth: 1 });
  const add = async (data, failure) => {
    const path = join(root, 'pack.zip');
    await writeFile(path, data);
    return call('attach_file', { ...on, path, ...(failure && { role: 'data' }) }, failure);
  };
  const files = { 'sigdb/elf/x86/64/own.sig': sig, 'sigdb/pe/x86/64/own.sig': sig, 'format/start': 'pfn start "x4 magic"\n' };
  const wrong = [
    [pack(files, { engine: '0.8.0' }), new RegExp(`made for Rizin 0\\.8\\.0, and this engine is Rizin ${version}\\.$`)],
    [pack(files, { license: '' }), /license/],
    [pack(files, { schema: 2 }), /newer version/],
    [pack(files, { files: listed({ ...files, 'format/start': 'pfn start "x8 magic"\n' }) }), /format\/start is not the file that the manifest describes/],
    [pack(files, { files: listed({ 'format/start': files['format/start'] }) }), /does not list sigdb/],
    [pack(files, { files: listed({ ...files, '': 'x' }) }), /The pack lacks ""\./],
    [pack(files, { files: { ...listed(files), 'format/start': null } }), /format\/start is not the file that the manifest describes/],
    [pack({ 'format/run': 'pfn a "x1 b"\n!ls\n' }), /Line 2/],
    [pack({ 'etc/own.sig': sig }), /wrong place/],
    [zip(files), /no signature file/],
  ];
  for (const [data, reason] of wrong) {
    const answer = await add(data, true);
    assert.equal(answer.code, 'invalid-pack');
    assert.match(answer.message, reason);
  }
  assert.equal((await call('project_files', on)).total, 0);

  const { file } = await add(pack(files));
  assert.deepEqual([file.role, file.signatures, file.pack], ['data', 2, { name: 'authored', version: '1.2', engine: version, license: 'CC0-1.0' }]);
  assert.equal((await call('read_format', { ...on, name: 'start', address: '0x0' })).source, 'pack.zip/format/start');
  const folder = join(root, 'sigdb', 'elf', 'x86', '64');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'own.sig'), sig);
  const want = native(sample('stripped'), 'aa', 'e flirt.sigdb.path=' + join(root, 'sigdb'), 'Fa', 'aflj')[3];
  assert.equal((await call('apply_signatures', { ...on, path: 'pack.zip' })).matched, 4);
  assert.deepEqual(names((await call('list_functions', { ...on, limit: 500 })).items), names(parseNativeJson(want)));
  assert.equal((await call('list_settings', { ...on, query: 'flirt.sigdb.path' })).items.find(row => row.name === 'flirt.sigdb.path').value, '');

  // rizin has signatures for arm, not msp430.
  for (const name of ['arm.o', 'msp430.o']) {
    const other = { context_id: (await call('context_create', { path: sample(name) })).context_id };
    await call('analysis_start', { ...other, depth: 1 });
    await call('attach_file', { ...other, path: join(root, 'pack.zip') });
    const none = await call('apply_signatures', { ...other, path: 'pack.zip' });
    assert.deepEqual([none.changed, none.targets], [false, ['elf x86 64', 'pe x86 64']], name);
  }

  // zi_read32 and labs of musl: the engine has signatures for them, the pack none.
  await writeFile(join(root, 'windows.zip'), pack({ 'sigdb/pe/x86/64/own.sig': sig }));
  const library = join(root, 'library');
  await writeFile(library, elf([['first', '0fb6070fb65703c1e01809d00fb65701c1e21009d00fb65702c1e20809d0c3'], ['second', '4889fa4889f848c1fa3f4831d04829d0c3']]));
  const linux = { context_id: (await call('context_create', { path: library })).context_id };
  await call('analysis_start', { ...linux, depth: 1 });
  await call('attach_file', { ...linux, path: join(root, 'windows.zip') });
  const none = await call('apply_signatures', { ...linux, path: 'windows.zip' });
  assert.deepEqual([none.changed, none.matched, none.targets], [false, 0, ['pe x86 64']]);
  const { items } = await call('list_settings', { ...linux, query: 'flirt.sigdb.load' });
  assert.ok(items.length > 1 && items.every(({ value }) => String(value) === 'true'), JSON.stringify(items));
});

test('a damaged zip file and signatures without a function are called that, and a removal says what stays', { skip, timeout }, async t => {
  const { call, root } = await workspace(t, true);
  const [sig] = await signatures(root);
  const on = { context_id: (await call('context_create', { path: sample('stripped') })).context_id };
  const add = async (name, data) => {
    await writeFile(join(root, name), data);
    return call('attach_file', { ...on, path: join(root, name) });
  };
  await call('analysis_start', { ...on, depth: 1 });
  const good = pack({ 'sigdb/elf/x86/64/own.sig': sig });
  const manifest = Buffer.from(good);
  manifest[good.indexOf('rzweb-data')] ^= 1;
  for (const [name, data] of [['cut.zip', good.subarray(0, -40)], ['half.zip', good.subarray(0, good.length / 2)], ['changed.zip', manifest]]) {
    const { file, note } = await add(name, data);
    assert.equal(file.role, 'other', name);
    assert.match(note, new RegExp(`^${name} is a damaged or incomplete zip file, so nothing in it can be used\\.`));
    const refused = await call('apply_signatures', { ...on, path: name }, true);
    assert.deepEqual([refused.code, refused.message], ['invalid-pack', note]);
  }
  assert.equal((await add('plain.zip', zip({ 'a.txt': 'text' }))).note, undefined);
  assert.match((await call('apply_signatures', { ...on, path: 'nothing' }, true)).message, /no reference data nothing/);

  // rizin reads zeros behind the header as one module without a function.
  const zeros = Buffer.concat([sig.subarray(0, 60), Buffer.alloc(200)]);
  await add('zeros.sig', zeros);
  await add('zeros.zip', pack({ 'sigdb/elf/x86/64/zeros.sig': zeros }));
  await add('empty.pat', '');
  for (const path of ['zeros.sig', 'zeros.zip', 'empty.pat']) {
    const refused = await call('apply_signatures', { ...on, path }, true);
    assert.deepEqual([refused.code, refused.detail.split(' It ')[0]], ['invalid-pack', 'This file has no signatures that Rizin can read.'], path);
  }
  await add('other.pat', 'B82B00000083C009C3'.padEnd(64, '.') + ' 00 0000 0009 :0000 plus_nine\n---\n');
  assert.equal((await call('apply_signatures', { ...on, path: 'other.pat' })).matched, 0);
  assert.equal((await call('detach_file', { ...on, path: 'other.pat' })).note, undefined);

  await add('own.zip', good);
  const { currentRevisionId: revision_id } = await call('context_get', on);
  assert.equal((await call('apply_signatures', { ...on, path: 'own.zip' })).matched, 4);
  const { note } = await call('detach_file', { ...on, path: 'own.zip' });
  assert.match(note, /^The function names from own\.zip stay\. context_restore_revision takes them back with a revision from before apply_signatures/);
  const named = async () => (await call('list_functions', { ...on, query: 'flirt.' })).items.length;
  assert.ok(await named());
  await call('context_restore_revision', { ...on, revision_id });
  assert.equal(await named(), 0);
});

test('the engine says which reference data it has', { skip, timeout }, async t => {
  const { call } = await workspace(t);
  const { data } = await call('runtime_info', {});
  assert.ok(data.find(row => row.name === 'System calls').files > 0);
  const signatures = data.find(row => row.name === 'Function signatures');
  const { later } = JSON.parse(readFileSync(join(RZWEB_WASM_DIR, 'manifest.json'), 'utf8'));
  assert.equal(signatures.files, Object.keys(later).filter(path => path.startsWith('sigdb/')).length);
});

test('checksums that rizin prints in reverse also come in the usual order', { skip, timeout }, async t => {
  const { call, root } = await workspace(t);
  writeFileSync(join(root, 'digits'), '123456789');
  const { context_id } = await call('context_create', { path: join(root, 'digits') });
  // the check values published by each algorithm's authors.
  const usual = { adler32: '091e01de', fletcher16: '1ede', fletcher32: 'df09d509', xxhash32: '937bad67' };
  const { checksums } = await call('checksum', { context_id, space: 'file', address: '0x0', algorithms: [...Object.keys(usual), 'crc32', 'xxhash64'] });
  assert.deepEqual(Object.fromEntries(checksums.map(row => [row.algorithm, row.usual ?? row.value])), { ...usual, crc32: 'cbf43926', xxhash64: '8cb841db40e6ae83' });
  for (const { algorithm, value } of checksums) {
    assert.equal(value, execFileSync(join(dirname(RZWEB_NATIVE), 'rz-hash'), ['-qq', '-a', algorithm, join(root, 'digits')], { encoding: 'utf8' }).trim());
  }
});

test('the checksum of a range equals rz-hash on the same bytes', { skip, timeout }, async t => {
  const { call, root } = await workspace(t);
  const hashed = (bytes, algorithm) => {
    writeFileSync(join(root, 'range'), bytes);
    return execFileSync(join(dirname(RZWEB_NATIVE), 'rz-hash'), ['-qq', '-a', algorithm, join(root, 'range')], { encoding: 'utf8' }).trim();
  };
  const algorithms = ['sha256', 'md5', 'crc32', 'xxhash64'];
  const expected = bytes => algorithms.map(algorithm => ({ algorithm, value: hashed(bytes, algorithm) }));
  for (const [file, mapped] of [['tiny', '0x401000'], ['arm.o', '0x8000034'], ['raw.bin', '0x0'], ['pe64.exe', '0x140001000']]) {
    const bytes = await readFile(sample(file));
    const on = { context_id: (await call('context_create', { path: sample(file) })).context_id, algorithms };
    assert.deepEqual(await call('checksum', { ...on, space: 'file', address: '0x0' }),
      { space: 'file', address: '0x0', length: bytes.length, checksums: expected(bytes) }, file);
    assert.deepEqual((await call('checksum', { ...on, space: 'file', address: '0x11', length: 33 })).checksums, expected(bytes.subarray(17, 50)), file);
    const { hex } = await call('read_bytes', { context_id: on.context_id, space: 'mapped', address: mapped, length: 24 });
    assert.deepEqual((await call('checksum', { ...on, space: 'mapped', address: mapped, length: 24 })).checksums, expected(Buffer.from(hex, 'hex')), file);
    const entropy = await call('checksum', { ...on, algorithms: ['entropy'], space: 'file', address: '0x0' });
    assert.ok(Math.abs(entropy.checksums[0].value - hashed(bytes, 'entropy')) < 1e-6, file);
    const beyond = await call('checksum', { ...on, space: 'file', address: '0x10', length: bytes.length }, true);
    assert.deepEqual([beyond.code, beyond.message], ['invalid-argument', `Only ${bytes.length - 16} bytes follow 0x10 in this file.`]);
    assert.equal((await call('checksum', { ...on, space: 'mapped', address: '0xffffffffffff0000' }, true)).code, 'not-found');
    const unknown = await call('checksum', { ...on, algorithms: ['sha256; s 0'], space: 'file', address: '0x0' }, true);
    assert.match(unknown.message, /Rizin has no checksum "sha256; s 0"\. It has .*sha256/);
  }
});
