import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, mkdir, open, truncate, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { needs } from './needs.mjs';
import { start } from './stdio.mjs';

const { RZWEB_TEST_ELF: sample, RZWEB_FIXTURES: fixtures, RZWEB_NATIVE } = process.env;

test('a wrong address or name is told by its code and in plain text', { skip: needs('RZWEB_WASM_DIR', 'RZWEB_TEST_ELF') }, async t => {
  const { call } = await start(t, ['--allow-write', '--allow-raw']);
  const { context_id } = await call('context_create', { path: sample });
  await call('command', { context_id, command: 's\0' }, 'invalid-argument');
  const on = { context_id };
  assert.match((await call('disasm', { ...on, address: '0x401020' }, 'not-analyzed')).message, /Analyze it first\. With count, any mapped address can be read\./);
  await call('analysis_start', { ...on, depth: 1 });
  for (const name of ['disasm', 'decompile', 'function_graph', 'function_briefing']) await call(name, { ...on, address: '0x10' }, 'not-found');
  await call('describe_location', { ...on, address: '0x10', kind: 'instruction' }, 'not-found');
  for (const name of ['function_briefing', 'function_graph', 'xrefs', 'decode_overrides']) await call(name, { ...on, address: 'ffffffffffffffff' }, 'invalid-argument');
  const { detail } = await call('rename_function', { ...on, address: '0x401020', name: 'sym._init' }, 'invalid-name');
  assert.match(detail, /^Another function is already named sym\._init\. Choose another name\.$/);
  for (const [name, reason] of [['rax', /^rax is a register of this processor.*Choose another name/], ['PC', /register/]]) {
    assert.match((await call('rename_function', { ...on, address: '0x401020', name }, 'invalid-name')).detail, reason);
    const change = { kind: 'prototype', name, returns: 'int', parameters: [] };
    assert.match((await call('edit_function_analysis', { ...on, address: '0x401020', change }, 'invalid-name')).detail, reason);
  }
  const words = { kind: 'prototype', returns: 'int', parameters: [{ name: 'unsigned', type: 'int' }] };
  assert.match((await call('edit_function_analysis', { ...on, address: '0x401020', change: words }, 'invalid-name')).detail, /^unsigned is a keyword of C/);
  assert.equal((await call('edit_setting', { ...on, name: 'cfg.bigendian', value: 'true' }, 'invalid-argument')).detail,
    "Rizin does not take \"true\" for cfg.bigendian. core: cannot change to big endian (arch 'x86' supports only little endian)");
  await call('list_flags', { ...on, space: 'two words' }, 'invalid-name');
  assert.equal((await call('command', { ...on, command: 'e asm.syntax=zzz' }, 'command-failed')).message, 'asm.syntax takes one of these: att, intel, jz, masm, regnum.');
  for (const [command, reason] of [
    ['e asm.syntax=zzz @ 0x401020', 'asm.syntax takes one of these: att, intel, jz, masm, regnum.'],
    ['pi 1 @e:asm.syntax=zzz', 'asm.syntax takes one of these: att, intel, jz, masm, regnum.'],
    ['e cfg.bigendian=maybe', 'cfg.bigendian is either true or false.'],
    ['e asm.os="zzz"', /^asm\.os takes one of these: darwin, .*, windows\.$/],
    ['e analysis.in=zzz', /^analysis\.in takes one of these: analysis\.bb, .*io\.sky\.rx/],
    ['e asm.features=avx,zzz', /^asm\.features takes some of these: /],
    ['e asm.cpu=zzz', 'asm.cpu takes one of these: x86.'],
    ['e asm.platform=zzz', 'asm.platform takes one of these: generic.'],
    ['e asm.arch=arm;e asm.cpu=zzz', /^asm\.cpu takes one of these: arm, .*cortexm.* No command was run\.$/],
    ['e asm.bytes=true asm.lines.width=abc', 'asm.lines.width takes a whole number.'],
    ...['abc', 'entry0', '12abc', '1.5', '08', '0x10+entry0', '?'].map(value => ['e search.maxhits=' + value, 'search.maxhits takes a whole number.']),
    ['e search.maxhits=99999999999999999999', 'search.maxhits takes a whole number of up to 64 bits.'],
  ]) {
    const { message } = await call('command', { ...on, command }, 'command-failed');
    if (typeof reason === 'string') assert.equal(message, reason, command);
    else assert.match(message, reason, command);
  }
  const kept = ['asm.bytes=NO', 'asm.bytes=on', 'asm.bits=0x20', 'asm.bits=64', 'asm.flags.middle=2', 'search.in=io.sky.rx', 'analysis.in=file', 'emu.skip=ds', 'bin.lang=', "asm.os='linux'",
    'search.str.check_ascii_freq=false', ...['10K', '1KiB', '0x10+4', '2*(3+4)', '-1', '0b11', '1e3', '077'].map(value => `search.maxhits='${value}'`)];
  const line = kept.map(set => `e ${set};e ${set.split('=')[0]}`).join(';');
  if (RZWEB_NATIVE) assert.equal((await call('command', { ...on, command: line })).output,
    execFileSync(RZWEB_NATIVE, ['-qq', '-e', 'scr.color=0', '-c', line, sample], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  await call('command', { ...on, command: 'e asm.arch=arm;e asm.cpu=cortexm;e asm.arch=x86;e asm.os=?' });
  for (const [name, value] of [['asm.cpu', 'zzz'], ['asm.platform', 'zzz'], ['analysis.in', 'zzz'], ['search.maxhits', '99999999999999999999']])
    await call('edit_setting', { ...on, name, value }, 'invalid-argument');
  assert.match((await call('command', { ...on, command: 'VV' }, 'command-failed')).message, /^Visual mode .*agf prints the graph/);
  const flag = change => call('edit_flag', { ...on, change: { name: 'mark', ...change } });
  assert.equal((await flag({ kind: 'add', address: '0x401020', size: 1 })).changed, true);
  const { currentRevisionId } = await call('context_get', on);
  assert.equal((await flag({ kind: 'change' })).changed, false);
  assert.equal((await call('context_get', on)).currentRevisionId, currentRevisionId);
  assert.equal((await flag({ kind: 'change', comment: 'x' })).changed, true);
});

test('a project whose program was closed says so, and an earlier revision brings it back', { skip: needs('RZWEB_WASM_DIR', 'RZWEB_TEST_ELF') }, async t => {
  const { call } = await start(t, ['--allow-write', '--allow-raw']);
  const { context_id } = await call('context_create', { path: sample });
  const symbols = code => call('search_records', { context_id, domain: 'symbols', query: '_init' }, code);
  const { id: revision_id } = await call('context_checkpoint', { context_id });
  const { total } = await symbols();
  assert.ok(total > 0);
  for (const command of ['ob-*', 'r 10']) {
    await call('command', { context_id, command });
    assert.match((await symbols('unsupported')).message, /^No program is loaded, only the bytes of the file\. .*restore an earlier version/);
    await call('context_restore_revision', { context_id, revision_id });
    assert.equal((await symbols()).total, total);
  }
});

test('a path that cannot be used is named as the client wrote it', { skip: needs('RZWEB_WASM_DIR', 'RZWEB_TEST_ELF') }, async t => {
  const { call, root } = await start(t, []);
  const { context_id } = await call('context_create', { path: sample });
  const nowhere = join(root, 'nowhere'), file = join(nowhere, 'a.rzwebprj');
  for (const name of ['context_create', 'context_import'])
    assert.equal((await call(name, { path: file }, 'file-unavailable')).message, `There is no file "${file}". Check the path.`);
  const save = path => call('context_export_bundle', { context_id, path }, 'file-unavailable').then(answer => answer.message);
  assert.equal(await save(file), `There is no folder "${nowhere}". Create it or choose another path.`);
  const inside = join(sample, 'a.rzwebprj');
  assert.equal(await save(inside), `There is no folder "${dirname(inside)}". Create it or choose another path.`);
  for (const name of ['context_create', 'context_import', 'list_members']) await call(name, { path: 'a\0b' }, 'invalid-path');
  await call('context_export_bundle', { context_id, path: 'a\0b.rzwebprj' }, 'invalid-path');
  // windows and root write into such a folder.
  if (process.platform === 'win32' || !process.getuid()) return;
  await mkdir(nowhere);
  await chmod(nowhere, 0o500);
  assert.match(await save(file), /a\.rzwebprj could not be written\. .* choose another path\.$/);
});

test('a text behind more bytes than rizin searches in one section is listed', { skip: needs('RZWEB_WASM_DIR') }, async t => {
  const { call, root } = await start(t, ['--allow-write']);
  const path = join(root, 'large.bin'), at = 101 * 2 ** 20;
  await writeFile(path, '');
  await truncate(path, at + 64);
  const file = await open(path, 'r+');
  await file.write('hello strings', at);
  await file.close();
  const { context_id } = await call('context_create', { path });
  assert.deepEqual((await call('list_strings', { context_id })).items.map(row => [row.string, row.file_offset]), [['hello strings', at]]);
});

test('a file that is no project or no pack is told as that', { skip: needs('RZWEB_WASM_DIR', 'RZWEB_TEST_ELF') }, async t => {
  const { call, root } = await start(t, ['--allow-write']);
  const { context_id } = await call('context_create', { path: sample });
  const file = async (name, data) => { await writeFile(join(root, name), data); return join(root, name); };
  const [empty, random, own] = [await file('empty.rzdb', ''), await file('random.rzdb', Buffer.alloc(300, 0x9c)), await file('own.rzdb', '/\ntype=rizin rz-db project\nversion=29\n')];
  for (const on of [{}, { context_id }]) {
    assert.match((await call('context_import', { ...on, path: empty }, 'invalid-bundle')).message, /^empty\.rzdb is empty\./);
    for (const path of [random, sample]) assert.match((await call('context_import', { ...on, path }, 'invalid-bundle')).message, /is no project\. Choose a \.rzwebprj file/);
  }
  assert.match((await call('context_import', { path: own }, 'invalid-bundle')).message, /pass the context_id/);
  const zip = Buffer.from('504b0506' + '00'.repeat(18), 'hex');
  for (const [name, data, reason] of [
    ['formats.zip', zip, /This zip file has no manifest\.json/],
    ['checked', 'pfn checked xd magic count\n', /Line 1 has no quotes\. Write pfn name "the format"\./],
    ['types', 'pfn a "x"\ntd struct a { int b; };\n', /Line 2 has no quotes\. Write td "the C type"\./],
    ['script', 'pfn a "x"\n!ls\n', /Line 2 is no definition/],
  ]) assert.match((await call('attach_file', { context_id, path: await file(name, data), role: 'data' }, 'invalid-pack')).message, reason);
});

test('a base from where a file would end behind the last address is refused with the highest one', { skip: needs('RZWEB_WASM_DIR', 'RZWEB_FIXTURES') }, async t => {
  const { call } = await start(t, []);
  const hex = value => '0x' + value.toString(16);
  for (const [name, last] of [['debug-pie', 2n ** 64n - 1n], ['pe64.exe', 2n ** 64n - 1n], ['elf32', 2n ** 32n], ['pe32.exe', 2n ** 32n]]) {
    const path = join(fixtures, name);
    const { context_id, detected } = await call('context_create', { path });
    const end = detected.maps.reduce((most, { to }) => BigInt(to) > most ? BigInt(to) : most, 0n);
    const highest = hex(last - end + BigInt(detected.base)), above = hex(BigInt(highest) + 1n);
    const ways = [
      (base, code) => call('context_create', { path, load_base: base }, code),
      (base, code) => call('context_create', { path, options: '-B ' + base }, code),
      (base, code) => call('context_create', { path, options: '-e bin.strings=false -B ' + base }, code),
      (base, code) => call('context_start_again', { context_id, load_base: base }, code),
    ];
    // option parsing is the same for every format.
    const tried = name === 'debug-pie' ? ways : [ways[0], ways[3]];
    for (const [way, base] of [...tried.map(way => [way, above]), [ways[0], hex(last - 1n)]]) {
      assert.equal((await way(base, 'invalid-base')).message, `This file cannot be loaded at base ${base}, because it would end behind the last address. Choose a base up to ${highest}.`);
    }
    assert.equal((await call('context_list')).items.filter(ctx => ctx.name.startsWith(name)).length, 1);
    assert.equal((await call('context_get', { context_id })).id, context_id);
    for (const way of tried) assert.equal((await call('context_get', { context_id: (await way(highest)).context_id })).loadBase, highest);
  }
  const path = join(fixtures, 'raw.bin'), target = { arch: 'x86', bits: 32, bigEndian: false };
  const { context_id } = await call('context_create', { path, target: { ...target, base: '0xffffff00' } });
  const past = { ...target, base: '0xffffff01' };
  for (const refused of [await call('context_create', { path, target: past }, 'invalid-base'), await call('context_start_again', { context_id, target: past }, 'invalid-base')]) {
    assert.equal(refused.message, 'The file has 256 bytes and does not fit above 0xffffff01. Choose an address up to 0xffffff00.');
  }
});

test('a target that cannot be used names the wrong part and the values that work', { skip: needs('RZWEB_WASM_DIR', 'RZWEB_FIXTURES') }, async t => {
  const { call } = await start(t, []);
  const path = join(fixtures, 'raw.bin');
  for (const [target, words] of [
    [{ arch: 'z80', bits: 16 }, /^z80 does not work with 16 bits\. Set bits to 8\.$/],
    [{ arch: 'arm', bits: 12 }, /^arm does not work with 12 bits\. Set bits to 16, 32 or 64\.$/],
    [{ arch: 'Z80', bits: 8 }, /^Rizin has no processor named Z80\. Did you mean z80\? arch takes 6502, .*, x86, /],
    [{ arch: 'nonsense', bits: 8 }, /^Rizin has no processor named nonsense\. arch takes 6502, /],
    [{ arch: 'x86', bits: 64, bigEndian: true }, /^x86 is always little endian\. Set bigEndian to false\.$/],
    [{ arch: 'm68k', bits: 32 }, /^m68k is always big endian\. Set bigEndian to true\.$/],
    [{ arch: 'arm', bits: 32, cpu: 'zz' }, /no cpu named zz\. cpu takes .*cortexm/],
  ]) for (const options of [undefined, '-e asm.bytes=true']) {
    const { message } = await call('context_create', { path, options, target: { bigEndian: false, base: 0, ...target } }, 'invalid-argument');
    assert.match(message, words, JSON.stringify(target));
  }
  assert.equal((await call('context_list')).total, 0);
});

test('bytes that a client without the right to write has changed are gone with its command', { skip: needs('RZWEB_WASM_DIR', 'RZWEB_TEST_ELF') }, async t => {
  const { call } = await start(t, ['--allow-raw']);
  const { context_id } = await call('context_create', { path: sample });
  const run = command => call('command', { context_id, command });
  const { output } = await run('p8 4 @ main');
  for (const command of ['oo+; wx 90909090 @ main', '(x; oo+; wx 90909090 @ main); .(x)', 'e io.cache=true; wx 90909090 @ main', '(y; e io.cache=true; wx 90909090 @ main); .(y)', "echo 'a\r'; oo+; wx 90909090 @ main; echo 'b'"]) {
    await call('command', { context_id, command }, 'not-permitted');
    assert.equal((await run('p8 4 @ main')).output, output, command);
  }
});

test('a processor of 4 bits opens with start options as it does without', { skip: needs('RZWEB_WASM_DIR', 'RZWEB_FIXTURES') }, async t => {
  const { call } = await start(t, ['--allow-raw']);
  const target = { arch: 'i4004', bits: 4, bigEndian: false, base: 0 };
  for (const options of [undefined, '-e asm.bytes=true']) {
    const { context_id } = await call('context_create', { path: join(fixtures, 'raw.bin'), options, target });
    assert.equal((await call('command', { context_id, command: 'e asm.arch;e asm.bits' })).output.trim(), 'i4004\n4', options);
  }
});
