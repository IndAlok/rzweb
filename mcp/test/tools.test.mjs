import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { inventoryPath } from '../dist/engine.js';
import { parseNativeJson } from '../dist/nativeJson.js';
import { errorCodes } from '../dist/toolError.js';
import { chip } from './chip.mjs';
import { needs } from './needs.mjs';
import { start } from './stdio.mjs';

const { RZWEB_WASM_DIR, RZWEB_OLDER_WASM_DIR, RZWEB_TEST_ELF: sample, RZWEB_NATIVE, RZWEB_CONTAINERS } = process.env;

const manifest = RZWEB_WASM_DIR && JSON.parse(readFileSync(join(RZWEB_WASM_DIR, 'manifest.json'), 'utf8'));
const native = command => execFileSync(RZWEB_NATIVE,
  ['-N', '-qq', '-e', 'scr.color=0', '-e', 'scr.utf8=false', '-c', 'aa', '-c', command, sample],
  { encoding: 'utf8', timeout: 60000, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
const nativeJson = command => parseNativeJson(native(command));

const editTools = main => ({
  rename_function: { address: main, name: 'entry_point' },
  set_comment: { address: main, text: 'über' },
  set_highlight: { address: main, color: 'red' },
  edit_flag: { change: { kind: 'add', name: 'mark.here', address: main, size: 4 } },
  edit_type: { change: { kind: 'rename', name: 'nope_t', next: 'nope2_t' } },
  edit_typed_address: { address: main, change: { kind: 'set', type: 'int' } },
  edit_function_analysis: { address: main, change: { kind: 'convention', name: 'ms' } },
  edit_decode_overrides: { address: main, change: { kind: 'size', bytes: 2 } },
  attach_file: { path: sample, as: 'copy' },
  apply_signatures: { path: 'own.pat' },
  load_registers: { path: 'chip.svd' },
  search_yara: { rules: 'rule start { strings: $a = "ELF" condition: $a }' },
  link_library: { library: 'libc.so.6' },
  detach_file: { path: 'copy' },
  edit_mapping: { change: { kind: 'add', offset: 0, address: '0x10000000', size: 16 } },
  context_pin_revision: { pinned: true },
  edit_setting: { name: 'asm.syntax', value: 'att' },
  command: { command: 's' },
});

for (const flags of [[], ['--allow-write', '--allow-raw']]) {
  test('every tool answers over stdio ' + (flags.join(' ') || 'by default'), {
    skip: needs('RZWEB_WASM_DIR', 'RZWEB_TEST_ELF', 'RZWEB_CONTAINERS'), timeout: 300000,
  }, async t => {
    const { root, client, call, called } = await start(t, flags);
    const { permissions, plugins } = await call('runtime_info');
    assert.deepEqual(plugins?.map(({ name, commit }) => [name, commit]), manifest.plugins?.map(({ name, commit }) => [name, commit]));
    assert.deepEqual(permissions, { editAnnotations: !!flags.length, rawCommands: !!flags.length });
    const inventory = await call('runtime_inventory', { query: 'aflj' }, inventoryPath() ? undefined : 'unavailable');
    if (inventoryPath()) assert.ok(inventory.items.length);
    assert.ok((await call('list_formats', { filter: 'mips' })).processors.length);

    const { context_id } = await call('context_create', { path: sample });
    const on = { context_id };
    assert.deepEqual((await call('propose_targets', on)).proposals, []);
    await call('find_debug_file', on, 'not-permitted');
    await call('analysis_start', { ...on, depth: 1 });
    assert.equal((await call('analysis_status', on)).live, true);
    assert.equal((await call('analysis_cancel', on)).requested, false);

    const functions = (await call('list_functions', { ...on, limit: 1000 })).items;
    const main = functions.find(row => row.name === 'main').address;
    const strings = await call('list_strings', { ...on, limit: 1000 });
    const sections = await call('list_records', { ...on, table: 'iSj', limit: 100 });
    const info = await call('binary_info', on);
    const { listing } = await call('disasm', { ...on, address: main });
    const type = await call('inspect_type', { ...on, category: 'type', name: 'int' });
    const refs = await call('xrefs', { ...on, address: main });
    if (RZWEB_NATIVE) {
      const pick = row => [row.name, row.size];
      assert.deepEqual(functions.map(pick), nativeJson('aflj').map(pick));
      assert.deepEqual(strings.items.map(row => row.string), nativeJson('izzj').map(row => row.string));
      assert.deepEqual(sections.items.map(row => row.record), nativeJson('iSj'));
      assert.deepEqual(info.bin, nativeJson('ij').bin);
      assert.equal(listing.trim(), native('pdf @ ' + main).trim());
      assert.deepEqual(type.record, nativeJson('tj "int"'));
      assert.deepEqual(refs.to.map(row => row.from), nativeJson('axtj @ ' + main).map(row => row.from));
    }
    const settings = await call('list_settings', { ...on, limit: 250 });
    assert.equal(settings.items.find(row => row.name === 'asm.bytes').value, 'false');
    assert.deepEqual(await call('list_settings', { ...on, changed: true }), { items: [], total: 0, offset: 0, limit: 50 });
    if (RZWEB_NATIVE) {
      assert.equal(settings.total, native('elq').trim().split('\n').length);
      const named = nativeJson('elJ').filter(({ name, desc }) => /define/i.test(`${name} ${desc}`)).map(row => row.name);
      assert.deepEqual((await call('list_settings', { ...on, query: 'define' })).items.map(row => row.name).sort(), named.sort());
    }
    const help = await call('command_help', { ...on, query: 'rename function' });
    const { args, summary } = help.items.find(row => row.name === 'afn');
    assert.deepEqual([args, summary], [' <new name>', 'Rename function at current seek']);
    const [setting] = (await call('command_help', { ...on, query: 'e', limit: 1 })).items;
    assert.deepEqual([setting.name, setting.details[0].title], ['e', 'Examples']);
    const [visual] = (await call('command_help', { ...on, query: 'VV', limit: 1 })).items;
    assert.match(visual.summary + visual.description, /^Not possible here\. .*Graph view/s);
    if (RZWEB_NATIVE) {
      const known = Object.values(nativeJson('?*j')).filter(row => /rename/i.test(row.summary) && /function/i.test(row.cmd + row.summary));
      assert.deepEqual(help.items.map(row => row.name).sort(), known.map(row => row.cmd).sort());
    }

    assert.equal((await call('function_briefing', { ...on, address: main })).summary.name, 'main');
    assert.ok((await call('function_graph', { ...on, address: main })).blocks.length);
    assert.ok((await call('call_graph', on)).edges.length);
    assert.ok((await call('decompile', { ...on, address: main })).engine);
    assert.equal((await call('describe_location', { ...on, address: main, kind: 'instruction' })).address, main);
    assert.equal((await call('evaluate_instructions', { ...on, address: main, steps: 1 })).steps[0].address, main);
    await call('decode_overrides', { ...on, address: main });
    await call('list_flags', { ...on, query: 'main' });
    assert.ok((await call('export_table', { ...on, path: join(root, 'sections.csv'), table: 'iSj' })).rows);
    assert.equal((await call('export_report', on)).manifest.table, 'Findings');
    assert.ok((await call('search_records', { ...on, domain: 'functions', query: 'main' })).total);
    const magic = await call('search_file', { ...on, kind: 'hex', query: '7f454c46' });
    assert.deepEqual(magic.matches, [0]);
    assert.equal((await call('read_bytes', { ...on, space: 'file', address: '0', length: 4 })).hex, '7f454c46');
    assert.ok((await call('list_members', { path: join(RZWEB_CONTAINERS, 'samples.a') })).total);
    const debug = await call('context_create', { path: join(RZWEB_CONTAINERS, 'shapes-stripped') });
    assert.ok((await call('debug_companion_records', { context_id: debug.context_id,
      path: join(RZWEB_CONTAINERS, 'shapes.debug') })).total);
    assert.equal((await call('project_files', on)).total, 0);
    await call('source_lines', { ...on, address: main }, 'not-found');
    assert.notEqual((await call('context_start_again', on)).context_id, context_id);

    assert.equal((await call('checksum', { ...on, space: 'file', address: '0', length: 4, algorithms: ['xor8'] })).checksums[0].value, '30');
    assert.equal((await call('read_format', { ...on, source: 'elf64', name: 'elf_header', address: '0x400000' })).size, 64);

    const revision_id = (await call('context_checkpoint', on)).id;
    const fork = await call('context_fork', on);
    assert.equal((await call('compare_contexts', { ...on, baseline_id: fork.id })).total ?? 0, 0);
    const path = join(root, 'saved.rzwebprj');
    await call('context_export_bundle', { ...on, path });
    const copy = await call('context_import', { path });
    assert.notEqual(copy.context_id, context_id);
    await call('context_restore_revision', { ...on, revision_id });

    const before = (await call('context_get', on)).currentRevisionId;
    if (flags.length) {
      for (const [name, text] of [['own.pat', '4883EC084883C408C3' + '.'.repeat(46) + ' 00 0000 0009 :0000 _fini \n'], ['chip.svd', chip]]) {
        await writeFile(join(root, name), text);
        await call('attach_file', { ...on, path: join(root, name) });
      }
    }
    for (const [name, args] of Object.entries(editTools(main))) {
      const input = { ...on, ...args, ...(name === 'context_pin_revision' && { revision_id }), ...(name === 'link_library' && { project_id: debug.context_id }) };
      if (!flags.length) await call(name, input, 'not-permitted');
      else if (name === 'edit_type') {
        await client.callTool({ name, arguments: { ...on, change: { kind: 'import', source: 'struct pair { int a; int b; };' } } });
        called.add(name);
        assert.equal((await call('inspect_type', { ...on, category: 'type', name: 'pair' })).record.size, 64);
      } else await call(name, input);
    }
    const after = await call('context_get', on);
    assert.equal(after.currentRevisionId === before, !flags.length);
    if (flags.length) {
      const names = (await call('list_functions', { ...on, limit: 1000 })).items.map(row => row.name);
      assert.ok(names.includes('entry_point') && !names.includes('main'));
      assert.equal((await call('command', { ...on, command: 'CC. @ ' + main })).output.trim(), 'über');
      const [setting, ...others] = (await call('list_settings', { ...on, changed: true })).items;
      assert.deepEqual([setting.name, setting.opened, setting.value, others.length], ['asm.syntax', 'intel', 'att', 0]);
      const kept = (await call('context_get', on)).currentRevisionId;
      for (const [name, value, code] of [['asm.syntax', 'zzz', 'invalid-argument'], ['nosuch.key', '1', 'not-found'],
        ['cmd.fcn.new', 'wx 90', 'not-permitted'], ['analysis.fcnprefix', '', 'invalid-argument']]) await call('edit_setting', { ...on, name, value }, code);
      const refused = await call('edit_setting', { ...on, name: 'asm.pcalign', value: '7' }, 'invalid-argument');
      assert.match(refused.detail, /^Rizin does not take "7" for asm.pcalign. Alignment is only defined/);
      assert.equal((await call('context_get', on)).currentRevisionId, kept);
      // rizin can only replace a platform.
      for (const value of ['generic', '']) assert.equal((await call('edit_setting', { ...on, name: 'asm.platform', value })).value, value);
      assert.equal((await call('list_settings', { ...on, changed: true })).total, 1);

      const { address } = functions.find(row => row.name === 'entry0');
      const named = async () => (await call('search_records', { ...on, domain: 'instructions', query: 'BP, BP', function_address: address })).total;
      await call('edit_setting', { ...on, name: 'asm.syntax', value: 'intel' });
      assert.equal(await named(), 0);
      await call('edit_setting', { ...on, name: 'asm.sub.reg', value: 'true' });
      assert.equal(await named(), 1);
      await call('context_close', on);
      assert.equal(await named(), 1);
    }
    const kept = await call('storage_report');
    assert.ok(kept.projects.some(row => row.context_id === fork.id && row.revisions));
    await call('context_update', { context_id: fork.id, archived: true }, flags.length ? undefined : 'not-permitted');
    await call('context_delete', { context_id: fork.id, name: fork.name }, flags.length ? undefined : 'not-permitted');
    await call('context_close', on);
    assert.ok((await call('context_list')).items.some(row => row.id === context_id));

    const tools = (await client.listTools()).tools.map(tool => tool.name);
    assert.deepEqual([...called].sort(), tools.sort());
    for (const { name } of (await client.listPrompts()).prompts) {
      const prompt = await client.getPrompt({ name, arguments: name === 'analyze_function' ? { ...on, address: main } : on });
      const { text } = prompt.messages[0].content;
      assert.ok(text.includes(context_id) && !text.includes('{'), name);
      for (const word of text.match(/\b(?:list|function|binary|search)_\w+/g) ?? []) assert.ok(tools.includes(word), word);
    }
  });
}

test('a mistyped argument changes nothing', { skip: needs('RZWEB_WASM_DIR', 'RZWEB_TEST_ELF'), timeout: 300000 }, async t => {
  const { client, call } = await start(t, ['--allow-write']);
  const closed = value => {
    if (!value || typeof value !== 'object') return true;
    if (value.type === 'object' && value.additionalProperties !== false) return false;
    return Object.values(value).every(closed);
  };
  for (const { name, inputSchema } of (await client.listTools()).tools) assert.ok(closed(inputSchema), name);
  const { context_id } = await call('context_create', { path: sample });
  const address = (await call('list_records', { context_id, table: 'iej' })).items[0].address;
  const { revision_id } = await call('set_comment', { context_id, address, text: 'checked' });
  const answer = await client.callTool({ name: 'set_comment', arguments: { context_id, address, comment: 'second thought' } });
  assert.equal(answer.isError, true);
  assert.match(answer.content[0].text, /comment/);
  assert.equal((await call('set_comment', { context_id, address, text: 'checked' })).changed, false);
  assert.equal((await call('context_get', { context_id })).currentRevisionId, revision_id);
});

test('every failure has a listed code', { skip: needs('RZWEB_WASM_DIR', 'RZWEB_TEST_ELF'), timeout: 300000 }, async t => {
  const { root, client, call } = await start(t, ['--allow-write', '--allow-raw', '--allow-network']);
  const { properties } = JSON.parse(await readFile(new URL('../schema.json', import.meta.url), 'utf8'));
  assert.deepEqual(properties.error.properties.code.enum, [...errorCodes]);
  const address = '0x401000', path = join(root, 'missing.rzwebprj');
  const values = { address, path, name: 'main', text: 'a', command: 's', query: 'main', length: 4, space: 'file', kind: 'hex', color: 'red',
    table: 'iSj', value: 'att', category: 'type', domain: 'functions', pinned: true, revision_id: 'none', baseline_id: 'none', project_id: 'none', library: 'libc' };
  const kinds = { describe_location: 'function', edit_flag: { kind: 'remove-space' }, edit_type: { kind: 'remove', name: 'int' },
    edit_typed_address: { kind: 'remove' }, edit_function_analysis: { kind: 'remove' }, edit_decode_overrides: { kind: 'clear-data' },
    edit_mapping: { kind: 'remove', id: 1 }, context_update: { name: 'b' } };
  let count = 0;
  for (const { name, inputSchema } of (await client.listTools()).tools) {
    if (!inputSchema.required?.includes('context_id')) continue;
    const input = Object.fromEntries(inputSchema.required.map(key => [key, values[key] ?? kinds[name]]));
    if (name === 'describe_location') input.kind = 'function';
    if (name === 'debug_companion_records') delete input.table;
    if (name === 'search_yara') input.path = 'a.yar';
    if (name === 'export_table') input.path = join(root, 'sections.csv');
    await call(name, { ...input, context_id: 'none' }, 'not-found');
    count++;
  }
  assert.ok(count > 25);
  await mkdir(join(root, 'folder'));
  await writeFile(join(root, 'empty'), '');
  await call('context_create', { path }, 'file-unavailable');
  await call('context_import', { path }, 'file-unavailable');
  await call('context_create', { path: join(root, 'folder') }, 'invalid-path');
  await call('context_create', { path: join(root, 'empty') }, 'open-failed');
});

test('an engine from before the session abi reads and refuses byte edits', {
  skip: needs('RZWEB_OLDER_WASM_DIR', 'RZWEB_TEST_ELF'), timeout: 300000,
}, async t => {
  const { call } = await start(t, ['--allow-write', '--allow-raw'], { RZWEB_WASM_DIR: RZWEB_OLDER_WASM_DIR });
  const { context_id } = await call('context_create', { path: sample });
  await call('analysis_start', { context_id, depth: 1 });
  const { address } = (await call('list_functions', { context_id, query: 'main' })).items[0];
  await call('set_comment', { context_id, address, text: 'kept' });
  await call('command', { context_id, command: 'wx 90 @ ' + address }, 'unsupported');
  await call('context_close', { context_id });
  assert.match((await call('command', { context_id, command: 'CC. @ ' + address })).output, /kept/);
});
