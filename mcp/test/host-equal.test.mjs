import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join, sep } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { chip } from './chip.mjs';
import { connect, startHost } from './host.mjs';
import { needs } from './needs.mjs';
import { start } from './stdio.mjs';

const { RZWEB_TEST_ELF: sample, RZWEB_FIXTURES } = process.env;
const skip = needs('RZWEB_WASM_DIR', 'RZWEB_TEST_ELF', 'RZWEB_FIXTURES');
const main = '0x401106';
const unknown = '00000000-0000-4000-8000-000000000000';

// ids, times and durations differ per run, and so do the hash and size of a saved state. ids keep their
// number, so related ones are still compared.
function reader(root) {
  const ids = [unknown];
  // json doubles backslashes, and an option line quotes a name with one.
  const folder = root + sep;
  const written = JSON.stringify(folder).slice(1, -1);
  return text => (written === folder ? text : text.replaceAll(new RegExp(`'${written.replace(/\W/g, '\\$&')}([\\w./-]+)'`, 'g'), '$1')).replaceAll(written, '').replaceAll(folder, '')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}/g, id => 'id ' + (ids.includes(id) ? ids.indexOf(id) : ids.push(id) - 1))
    .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, 'time').replace(/\b1[789]\d{11}(\.\d+)?\b/g, '"time"')
    .replace(/("milliseconds"|"databaseHash"|"databaseBytes"): [\w."]+/g, '$1: 0').replace(/\bTook [^"\\]*? s\./g, 'Took time.');
}
// a saved state holds stage times in milliseconds, so its size varies by their digits.
const digits = 32;
const sizes = text => [...text.matchAll(/"databaseBytes": (\d+)/g)].map(([, size]) => Number(size));

const at = { address: main };
// name, arguments, and what later steps need of the answer. `file` is a writable path.
const steps = [
  ['context_create', ({ file }) => ({ path: file('sample'), analysis_depth: 2 }), ({ context_id }, known) => { known.context_id = context_id; }],
  ['analysis_start', { depth: 2 }],
  ['analysis_status'], ['context_list', { context_id: undefined }], ['context_get'], ['binary_info'], ['list_functions', { limit: 100 }],
  ['list_strings', { limit: 50 }], ['list_strings', { min_length: 6, encoding: 'utf8' }], ['list_flags', { limit: 30 }],
  ...['iSj', 'isj', 'iij', 'iEj', 'axlj', 'tsj', 'avglj'].map(table => ['list_records', { table, limit: 40 }]),
  ['function_briefing', at], ['decompile', at], ['disasm', { ...at, count: 40 }], ['read_bytes', { space: 'file', address: '0x0', length: 128 }],
  ['read_bytes', { space: 'mapped', address: main, length: 32 }], ['checksum', { space: 'mapped', address: main, length: 32 }], ['function_graph', at], ['call_graph'], ['call_graph', { ...at, direction: 'callers' }],
  ['search_file', { query: 'ELF', kind: 'string' }], ['search_file', { query: '7f454c46', kind: 'hex' }], ['describe_location', { ...at, kind: 'function' }],
  ['describe_location', { ...at, kind: 'instruction' }], ['evaluate_instructions', { ...at, steps: 4 }], ['inspect_type', { category: 'type', name: 'int' }],
  ['decode_overrides', at], ['xrefs', at], ['list_settings', { limit: 200 }], ['command_help', { query: 'af', limit: 20 }], ['propose_targets'],
  ['rename_function', { ...at, name: 'start_here' }], ['set_comment', { ...at, text: 'first line\nzweite Zeile \u00fc\u4e2d' }], ['set_highlight', { ...at, color: 'green' }],
  ['edit_flag', { change: { kind: 'add', name: 'spot', address: '0x401110', size: 4 } }], ['edit_type', { change: { kind: 'import', source: 'struct pair { int a; long b; };' } }],
  ['edit_typed_address', { address: '0x404010', change: { kind: 'set', type: 'int', name: 'count' } }],
  ['edit_decode_overrides', { address: '0x401107', change: { kind: 'bits', bits: 32 } }], ['edit_decode_overrides', { address: '0x401107', change: { kind: 'bits', bits: null } }],
  ['edit_function_analysis', { ...at, change: { kind: 'no-return', value: true } }], ['edit_setting', { name: 'asm.syntax', value: 'att' }],
  ['context_update', { name: 'renamed', notes: 'some notes', tags: ['a', 'b'], pinned: true,
    bookmarks: [{ address: main, name: 'start' }], searches: [{ name: 'magic', tool: 'search_file', arguments: { query: 'ELF', kind: 'string' } }] }],
  ['context_checkpoint', {}, ({ id }, known) => { known.revision_id = id; }],
  ['command', { command: 'afl;axt @ ' + main + ';e asm.syntax' }], ['command', { command: 'CCu other @ 0x401120' }], ['command', { command: 'wx 90 @ ' + main }],
  ['search_records', { domain: 'comments', query: 'zeile' }], ['search_records', { domain: 'functions', query: 'start' }], ['list_records', { table: 'CClj' }],
  ['disasm', { ...at, count: 10 }], ['read_bytes', { space: 'file', address: '0x1106', length: 4 }], ['context_get'],
  ['context_fork', { name: 'second' }, ({ context_id, id }, known) => { known.second = context_id ?? id; }],
  ['context_pin_revision', known => ({ revision_id: known.revision_id, pinned: true })],
  ['context_restore_revision', known => ({ revision_id: known.revision_id })], ['read_bytes', { space: 'file', address: '0x1106', length: 4 }],
  ['compare_contexts', known => ({ baseline_id: known.second })], ['compare_contexts', known => ({ baseline_id: known.second, bytes: true })],
  ['context_close'], ['context_get'],
  ['export_table', known => ({ path: known.file('symbols.csv'), table: 'isj' }), 'symbols.csv'],
  ['export_table', known => ({ path: known.file('symbols.json'), table: 'isj', query: 'main' }), 'symbols.json'],
  ['export_report', known => ({ path: known.file('report.md') }), 'report.md'], ['export_report', { path: undefined }],
  ['context_export_bundle', known => ({ path: known.file('project.rzwebprj') })], ['context_export_bundle', known => ({ path: known.file('sample.patched'), format: 'binary' }), 'sample.patched'],
  ...['legacy', 'raw', 'raw-0.9'].map(format => ['context_export_bundle', known => ({ path: known.file(`for-${format}.${format === 'legacy' ? 'rzwebprj' : 'rzdb'}`), format })]),
  ['context_import', known => ({ context_id: undefined, path: known.file('project.rzwebprj') }), ({ context_id }, known) => { known.context_id = context_id; }],
  ['context_get'], ['search_records', { domain: 'comments', query: 'zeile' }],
  ['project_files'], ['attach_file', known => ({ path: known.file('noise'), as: 'lib/noise', role: 'other' })], ['project_files'],
  ['attach_file', known => ({ path: known.file('own.pat') })], ['apply_signatures', { path: 'own.pat' }],
  ['attach_file', known => ({ path: known.file('chip.svd') })], ['load_registers', { path: 'chip.svd' }],
  ['attach_file', known => ({ path: known.file('own.yar') })], ['search_yara', { path: 'own.yar' }], ['read_format'],
  ['read_format', { source: 'elf64', name: 'elf_header', address: '0x400000' }],
  ['detach_file', { path: 'lib/noise' }], ['edit_mapping', { change: { kind: 'add', offset: 0, address: '0x10000000', size: 64 } }], ['list_records', { table: 'omlj' }],
  ['context_start_again', { load_base: '0x500000', name: 'moved' }],
  ['context_create', known => ({ context_id: undefined, path: known.file('shapes') }), ({ context_id }, known) => { known.shapes = context_id; }],
  ['link_library', known => ({ library: 'libc.so.6', project_id: known.shapes })], ['list_records', { table: 'ilj' }], ['list_records', { table: 'iij' }],
  ['attach_file', known => ({ context_id: known.shapes, path: known.file('shapes.c'), as: '/fixture/shapes.c', role: 'source' })],
  ['source_lines', known => ({ context_id: known.shapes, address: main, radius: 2 })],
  ['list_formats', { context_id: undefined }], ['list_members', known => ({ context_id: undefined, path: known.file('sample.gz') })],
  ['context_create', known => ({ context_id: undefined, path: known.file('sample.gz') })], ['context_create', known => ({ context_id: undefined, path: known.file('cut.gz') })],
  ['context_create', known => ({ context_id: undefined, path: known.file('noise'), target: { arch: 'arm', bits: 32, bigEndian: false, base: '0x8000' } })],
  ['context_create', known => ({ context_id: undefined, path: known.file('sample'), options: `-w -A -B 0x700000 -I '${known.file('early.rz')}' -i '${known.file('late.rz')}' -c 's; afl~?'` })],
  ['analysis_cancel'], ['context_update', { archived: true }], ['context_list', { context_id: undefined, query: 'renamed' }, ({ elsewhere }) => assert.match(elsewhere, /archived: true/)],
  ['context_delete', known => ({ context_id: known.second, name: 'second' })], ['context_list', { context_id: undefined }],
];
const refused = [
  ['context_export_bundle', known => ({ path: known.file('project.zip') })], ['context_import', known => ({ context_id: undefined, path: known.file('sample') })], ['context_import', known => ({ context_id: undefined, path: known.file('cut.rzwebprj') })],
  ['context_create', known => ({ context_id: undefined, path: known.file('empty') })], ['debug_companion_records', known => ({ path: known.file('noise') })],
  ['context_create', known => ({ context_id: undefined, path: known.file('sample'), options: '-b 77' })],
  ['binary_info', { context_id: unknown }], ['disasm', { address: 'somewhere' }], ['disasm', { address: '0xffffffffffff', count: 3 }], ['decompile', { address: '0x404010' }],
  ['rename_function', { address: '0x10', name: 'nothing' }], ['edit_type', { change: { kind: 'import', source: 'struct {{' } }], ['list_records', { table: 'nope' }],
  ['command', { command: 'thereisnosuchcommand' }], ['command', { command: '!ls' }], ['command', { command: 'o /etc/passwd' }], ['binary_info', { more: 1 }], ['no_such_tool'],
  ['context_delete', { name: 'wrong' }], ['source_lines', at], ['load_registers', { path: 'own.pat' }], ['search_yara', { path: 'nothing' }], ['search_yara', { rules: 'rule a { condition: nothing }' }], ['detach_file', { path: 'nothing' }], ['link_library', { library: 'nothing', project_id: unknown }],
  ['link_library', known => ({ library: 'libc.so.6', project_id: known.context_id })],
];
// about the server itself, or local only.
const about = ['runtime_info', 'runtime_inventory', 'storage_report', 'find_debug_file'];

test('every tool answers what the local server answers', { skip, timeout: 900_000 }, async t => {
  const host = await startHost(t);
  const hosted = await connect(t, host);
  const local = await start(t, ['--allow-write', '--allow-raw']);
  const program = await readFile(sample);
  const noise = Buffer.from(Array.from({ length: 4096 }, (_, at) => at * 7919 >> 3 & 255));
  const files = { sample: program, 'early.rz': Buffer.from('e asm.syntax=att\n'), 'late.rz': Buffer.from('e asm.syntax\ns 0x701106\n'), 'sample.gz': gzipSync(program), 'cut.gz': gzipSync(program).subarray(0, 3000), 'cut.rzwebprj': Buffer.from('RZWEBPRJ\x04' + '\0'.repeat(200)), empty: Buffer.alloc(0), noise,
    shapes: await readFile(join(RZWEB_FIXTURES, 'dwarf4')), 'own.pat': Buffer.from('4883EC084883C408C3' + '.'.repeat(46) + ' 00 0000 0009 :0000 _fini \n'), 'chip.svd': Buffer.from(chip), 'own.yar': Buffer.from('rule start { strings: $a = "ELF" condition: $a }\n'), 'shapes.c': Buffer.from('one\ntwo\nthree\nfour\nfive\nsix\nseven\n') };
  for (const [name, data] of Object.entries(files)) {
    await writeFile(join(local.root, name), data);
    assert.equal((await hosted.send(name, data)).status, 201);
  }
  assert.equal((await hosted.web('/account', { method: 'PATCH', body: JSON.stringify({ write: true, commands: true }) })).status, 200);
  const sides = [
    { client: local.client, clean: reader(local.root), known: { file: name => join(local.root, name) }, read: name => readFile(join(local.root, name)) },
    { client: hosted.client, clean: reader('/nothing'), known: { file: name => name }, read: async name => Buffer.from(await (await fetch(host.url + '/files/' + name, { headers: { authorization: 'Bearer ' + hosted.key } })).arrayBuffer()) },
  ];
  const used = new Set(about);
  const different = [];
  const compare = (what, one, other) => {
    if (one === other) return;
    const from = Math.max(0, [...one].findIndex((letter, place) => letter !== other[place]) - 60);
    different.push(`${what}\n  local:  ${JSON.stringify(one.slice(from, from + 300))}\n  hosted: ${JSON.stringify(other.slice(from, from + 300))}`);
  };
  for (const step of [...steps, ...refused]) {
    const [name, given, then] = step;
    used.add(name);
    const answers = await Promise.all(sides.map(async ({ client, clean, known }) => {
      const { file, ...input } = typeof given === 'function' ? given(known) : given ?? {};
      const { isError, content } = await client.callTool({ name, arguments: { context_id: known.context_id, ...input } }, undefined, { timeout: 300_000 });
      if (typeof then === 'function' && !isError) then(JSON.parse(content[0].text), known);
      return { isError: Boolean(isError), text: content.map(part => clean(part.text)).join('\n'), sizes: content.flatMap(part => sizes(part.text)) };
    }));
    const what = name + ' ' + (typeof given === 'function' ? given : JSON.stringify(given));
    if (answers.some(({ isError }) => isError !== refused.includes(step))) different.push(`${what} is not expected to answer ${answers.map(({ text }) => text.slice(0, 300)).join(' and ')}`);
    compare(what, ...answers.map(({ text }) => text));
    const [here, there] = answers.map(answer => answer.sizes);
    if (here.some((size, at) => Math.abs(size - there[at]) > digits)) different.push(`${what} has saved states of ${here} and ${there} bytes`);
    if (typeof then === 'string' && !answers[0].isError) compare(then, ...await Promise.all(sides.map(async ({ read, clean }) => clean((await read(then)).toString('latin1')))));
  }
  assert.equal(different.length, 0, different.join('\n'));
  const names = async client => (await client.listTools()).tools.map(({ name }) => name);
  const [here, there] = await Promise.all([names(local.client), names(hosted.client)]);
  assert.deepEqual(there.filter(name => !here.includes(name)), ['file_list', 'file_upload_link', 'file_download_link', 'file_delete', 'account_delete']);
  // a shared server asks no other one.
  assert.deepEqual(here.filter(name => !there.includes(name)), ['find_debug_file']);
  assert.deepEqual(here.filter(name => !used.has(name)), [], 'these tools need a step above');
});
