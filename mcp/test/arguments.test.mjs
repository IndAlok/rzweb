// each argument of each tool has a row.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { workspace } from './client.mjs';
import { needs } from './needs.mjs';

const { RZWEB_TEST_ELF: sample } = process.env;

const number = (min, max = Number.MAX_SAFE_INTEGER) => [min - 1, 1.5, max === Number.MAX_SAFE_INTEGER ? 2 ** 53 : max + 1, 1e308, '1'];
const long = length => 'x'.repeat(length + 1);
const count = number(0);
const id = ['', 'nobody', 7];
const address = ['', '0x', 'zz', '-1', '0x10000000000000000', -1, 1.5];
const place = ['', 'zz', '-1', '0x10000000000000000', -1, 1.5, 1e308];
const choice = ['', 'zz', 1];
const flag = ['', 'yes', 1];
// an empty text is valid here: no filter, or nothing kept.
const free = max => max ? [7, long(max)] : [7];
const text = max => ['', ...free(max)];
const list = [7, 'zz', {}];
const page = { offset: count, limit: number(1, 250) };
const target = {
  arch: text(), bits: number(1, 64), bigEndian: flag, cpu: text(), base: place, entry: place, regions: [...list, []],
  'regions.0.offset': count, 'regions.0.address': place, 'regions.0.size': number(1), 'regions.0.overlay': [false, 1],
};
const inside = (name, rows) => Object.fromEntries(Object.entries(rows).map(([path, wrong]) => [`${name}.${path}`, wrong]));
const context_id = id;
const query = free(512);
const x86 = { arch: 'x86', bits: 64, bigEndian: false, regions: [{ offset: 0, address: 0, size: 16 }] };
const records = {
  domain: choice, query: text(4096), case_sensitive: flag, exact: flag, reverse: flag, function_address: address, start: address, end: address, whole_file: flag,
};
const bytes = {
  query: text(4096), kind: choice, space: choice, encoding: choice, fold_ascii: flag, int_width: [3, 0, '4'], float_width: [16, '32'], big_endian: flag,
  start: place, end: place, alignment: number(1), reverse: flag,
};

const table = [
  ['runtime_info', {}, { diagnostics: flag }],
  ['runtime_inventory', {}, { query: free(200), status: choice, family: free(100), offset: count, limit: number(1, 100), include_checks: flag }],
  ['list_formats', {}, { filter: free(200) }],
  ['context_list', {}, { query, archived: flag, ...page }],
  ['context_update', {}, {
    context_id, name: text(255), notes: free(65536), tags: [...list, [long(64)], Array(33).fill('a')], pinned: flag, archived: flag, bookmarks: [...list, []], searches: [...list, []],
  }],
  ['context_update', { bookmarks: [{ address: '0x401020' }] }, { 'bookmarks.0.address': address, 'bookmarks.0.name': text(255) }],
  ['context_update', { searches: [{ name: 'a', tool: 'search_records', arguments: { domain: 'functions', query: 'a' } }] },
    { 'searches.0.name': text(80), 'searches.0.tool': choice, 'searches.0.arguments': [7, {}], ...inside('searches.0.arguments', records) }],
  ['context_update', { searches: [{ name: 'a', tool: 'search_file', arguments: { kind: 'hex', query: '90' } }] }, inside('searches.0.arguments', bytes)],
  ['context_delete', { name: 'tiny' }, { context_id, name: ['', 'another', 7] }],
  ['storage_report', {}, {}],
  ['context_get', {}, { context_id, log_offset: count }],
  ['list_members', { path: sample }, {
    path: text(), member: ['', -1, 1.5, 1e308, long(4096), Array(9).fill('a')], allow_growth: flag, filter: free(200), programs_only: flag, offset: count, limit: number(1, 500),
  }],
  ['propose_targets', {}, { context_id }],
  ['context_create', { path: sample }, {
    path: text(), name: text(255), analysis_depth: number(1, 3), member: ['', -1, 1.5, 1e308, long(4096), Array(9).fill('a')], allow_growth: flag, load_base: address,
    target: [7, 'x86', {}], target_from: id, options: free(65536),
  }],
  ['context_create', { path: sample, target: x86 }, inside('target', target)],
  ['context_import', { path: sample }, { path: text(), context_id: ['', 7] }],
  ['context_checkpoint', {}, { context_id }],
  ['context_restore_revision', {}, { context_id, revision_id: id }],
  ['context_fork', {}, { context_id, name: text(), revision_id: id }],
  ['context_start_again', {}, { context_id, name: text(255), load_base: address, target: [7, 'x86', {}] }],
  ['context_start_again', { target: x86 }, inside('target', target)],
  ['context_pin_revision', { pinned: true }, { context_id, revision_id: id, pinned: flag }],
  ['context_close', {}, { context_id }],
  ['context_export_bundle', { path: 'a.rzwebprj' }, { context_id, path: text(), format: choice, attached: flag }],
  ['analysis_start', {}, { context_id, depth: number(1, 3), again: flag, passes: [...list, [], ['zz']], range: [7, {}] }],
  ['analysis_start', { range: { from: '0x401020', to: '0x401040' } }, { 'range.from': address, 'range.to': address }],
  ['analysis_status', {}, { context_id }],
  ['analysis_cancel', {}, { context_id }],
  ['list_records', { table: 'isj' }, { context_id, table: choice, order: choice, query, ...page }],
  ['export_table', { table: 'isj', path: 'a.json' }, { context_id, path: text(), table: choice, order: choice, query }],
  ['export_report', { baseline_id: true }, { context_id, path: text(), baseline_id: id, baseline_revision: id }],
  ['list_flags', {}, { context_id, space: text(), query, ...page }],
  ['edit_flag', { change: { kind: 'remove', name: 'entry0' } }, { context_id, space: text(), change: [7, {}], 'change.kind': choice, 'change.name': text() }],
  ['edit_flag', { change: { kind: 'add', name: 'a', address: '0x401020', size: 1 } }, { 'change.name': text(), 'change.address': address, 'change.size': number(1) }],
  ['edit_flag', { change: { kind: 'alias', name: 'a', expression: 'entry0' } }, { 'change.name': text(), 'change.expression': text(280) }],
  ['edit_flag', { change: { kind: 'change', name: 'entry0' } }, {
    'change.name': text(), 'change.address': address, 'change.size': number(1), 'change.realname': free(1024), 'change.comment': free(), 'change.space': text(),
  }],
  ['edit_flag', { change: { kind: 'rename', name: 'entry0', next: 'a' } }, { 'change.name': text(), 'change.next': text() }],
  ['edit_flag', { change: { kind: 'new-space', name: 'a' } }, { 'change.name': text() }],
  ['edit_flag', { space: 'symbols', change: { kind: 'rename-space', name: 'a' } }, { 'change.name': text() }],
  ['edit_flag', { space: 'symbols', change: { kind: 'remove-space' } }, {}],
  ['list_functions', {}, { context_id, offset: count, limit: number(1, 1000), query: free() }],
  ['list_strings', {}, { context_id, offset: count, limit: number(1, 1000), contains: free(), min_length: number(1, 2047), encoding: choice, guesses: flag }],
  ['function_briefing', { address: '0x401020' }, { context_id, address }],
  ['decompile', { address: '0x401020' }, { context_id, address, selected: choice }],
  ['disasm', { address: '0x401020' }, { context_id, address, count: number(1, 256) }],
  ['read_bytes', { address: '0x401020', space: 'mapped', length: 4 }, { context_id, address, space: choice, length: number(1, 65536) }],
  ['checksum', { address: '0x401020', space: 'mapped', length: 4 }, { context_id, address, space: choice, length: number(1), algorithms: [...list, [], ['zz'], [''], Array(17).fill('md5')] }],
  ['function_graph', { address: '0x401020' }, { context_id, address, max_nodes: number(1, 5000) }],
  ['call_graph', { address: '0x401020' }, { context_id, address, direction: choice, expand: [...list, ['zz'], Array(65).fill('0x401020')], max_nodes: number(1, 5000) }],
  ['search_records', { domain: 'instructions', query: 'e' }, { context_id, ...records, page: count, limit: number(1, 2000), continue_from: ['', 'zz', '0x401021', 7] }],
  ['search_file', { kind: 'hex', query: '90' }, { context_id, ...bytes, page: count }],
  ['debug_companion_records', {}, { context_id, path: text(), table: choice, offset: count, limit: number(1, 100) }],
  ['project_files', {}, { context_id, role: choice, query, ...page }],
  ['attach_file', { path: sample }, { context_id, path: text(), role: choice, as: text(1024) }],
  ['find_debug_file', {}, { context_id, download: flag }],
  ['apply_signatures', { path: 'a.sig' }, { context_id, path: text(1024) }],
  ['load_registers', { path: 'a.svd' }, { context_id, path: text(1024) }],
  ['search_yara', { path: 'a.yar' }, { context_id, path: text(1024), rules: text() }],
  ['link_library', { library: 'libc.so.6', project_id: true }, { context_id, library: ['zz', ...text(1024)], project_id: id }],
  ['detach_file', { path: 'a' }, { context_id, path: text() }],
  ['compare_contexts', { baseline_id: true }, {
    context_id, baseline_id: id, baseline_revision: id, current_address: address, baseline_address: address, table: choice, include_unchanged: flag, bytes: flag, offset: count, limit: number(1, 100),
  }],
  ['describe_location', { address: '0x401020', kind: 'place' }, { context_id, address, kind: choice }],
  ['source_lines', { address: '0x401020' }, { context_id, address, root: text(), radius: number(0, 200) }],
  ['evaluate_instructions', { address: '0x401020' }, { context_id, address, registers: list, memory: list, steps: number(1, 256) }],
  ['evaluate_instructions', { address: '0x401020', registers: [{ name: 'rax', value: '0x1' }], memory: [{ address: '0x1000' }] }, {
    'registers.0.name': text(), 'registers.0.value': address, 'memory.0.address': address, 'memory.0.bytes': ['', 'zz', '9', 7], 'memory.0.size': number(1),
  }],
  ['inspect_type', { name: 'int', category: 'type' }, { context_id, name: text(4096), category: choice, address }],
  ['read_format', {}, { context_id, source: text(1100), name: text(200), address }],
  ['edit_type', { change: { kind: 'import' } }, { context_id, change: [7, {}], 'change.kind': choice, 'change.source': text(65536), 'change.files': [...list, []], 'change.confirm': flag }],
  ['edit_type', { change: { kind: 'import', files: [{ name: 'a.h', text: 'struct a { int b; };' }] } }, { 'change.files.0.name': text(255), 'change.files.0.text': free(65536) }],
  ['edit_type', { change: { kind: 'rename', name: 'a', next: 'b' } }, { 'change.name': text(4096), 'change.next': text(120), 'change.confirm': flag }],
  ['edit_type', { change: { kind: 'replace', name: 'a', source: 'struct a { int b; };' } }, { 'change.name': text(4096), 'change.source': text(65536), 'change.confirm': flag }],
  ['edit_type', { change: { kind: 'remove', name: 'a' } }, { 'change.name': text(4096), 'change.confirm': flag }],
  ['edit_typed_address', { address: '0x401020', change: { kind: 'set', type: 'int' } }, { context_id, address, change: [7, {}], 'change.kind': choice, 'change.type': text(512), 'change.name': text(120) }],
  ['edit_typed_address', { address: '0x401020', change: { kind: 'remove' } }, {}],
  ['edit_mapping', { change: { kind: 'add', offset: 0, address: '0x10000000', size: 16 } }, {
    context_id, change: [7, {}], 'change.kind': choice, 'change.offset': count, 'change.address': address, 'change.size': number(1),
  }],
  ['edit_mapping', { change: { kind: 'show', id: 1 } }, { 'change.id': count }],
  ['edit_mapping', { change: { kind: 'remove', id: 1 } }, { 'change.id': count }],
  ['decode_overrides', { address: '0x401020' }, { context_id, address }],
  ['edit_decode_overrides', { address: '0x401020', change: { kind: 'size', bytes: 1 } }, { context_id, address, change: [7, {}], 'change.kind': choice, 'change.bytes': number(1, 32) }],
  ['edit_decode_overrides', { address: '0x401020', change: { kind: 'bits', bits: 64 } }, { 'change.bits': [8, 1.5, '64'] }],
  ['edit_decode_overrides', { address: '0x401020', change: { kind: 'target', target: { type: 'jump', address: '0x401020' } } }, { 'change.target': [7, {}], 'change.target.type': choice, 'change.target.address': address }],
  ['edit_decode_overrides', { address: '0x401020', change: { kind: 'number-base', base: null } }, { 'change.base': choice, 'change.number': number(0, 7) }],
  ['edit_decode_overrides', { address: '0x401020', change: { kind: 'enum', name: null } }, { 'change.name': text(128), 'change.number': number(0, 7) }],
  ['edit_decode_overrides', { address: '0x401020', change: { kind: 'member', name: null } }, { 'change.name': text(128), 'change.number': number(0, 7) }],
  ['edit_decode_overrides', { address: '0x401020', change: { kind: 'mark-data', bytes: 1 } }, { 'change.bytes': number(1, 65536) }],
  ['edit_decode_overrides', { address: '0x401020', change: { kind: 'mark-items', size: 1, count: 1 } }, { 'change.size': [3, 0, '1'], 'change.count': number(1, 4096) }],
  ['edit_decode_overrides', { address: '0x401020', change: { kind: 'mark-string' } }, { 'change.encoding': choice, 'change.bytes': number(1, 65536) }],
  ['edit_decode_overrides', { address: '0x401020', change: { kind: 'mark-format', format: 'x' } }, { 'change.format': text(512), 'change.bytes': number(1, 65536) }],
  ['edit_decode_overrides', { address: '0x401020', change: { kind: 'clear-data' } }, { 'change.bytes': number(1, 65536) }],
  ...Object.entries({
    'rename-variable': [{ name: 'a', next: 'b' }, { name: text(120), next: text(120) }],
    'variable-type': [{ name: 'a', type: 'int' }, { name: text(120), type: text(512) }],
    convention: [{ name: 'ms' }, { name: ['zz', ...text(120)] }],
    create: [{ name: 'a' }, { name: text(255) }],
    resize: [{ end: '0x401030' }, { end: address }],
    reanalyze: [{}, {}],
    'add-block': [{ address: '0x401020', size: 4 }, { address, size: number(1, 65536), jump: address, fail: address }],
    'remove-block': [{ address: '0x401020' }, { address }],
    'no-return': [{ value: true }, { value: flag }],
    'recover-variables': [{}, {}],
    remove: [{}, {}],
    prototype: [{ returns: 'int', parameters: [{ name: 'a', type: 'int' }] }, {
      name: text(255), returns: text(128), parameters: [...list, Array(17).fill({ name: 'a', type: 'int' })], 'parameters.0.name': text(120), 'parameters.0.type': text(512), variadic: flag,
    }],
  }).map(([kind, [change, rows]]) => ['edit_function_analysis', { address: '0x401020', change: { kind, ...change } }, inside('change', rows)]),
  ['edit_function_analysis', { address: '0x401020', change: { kind: 'reanalyze' } }, { context_id, address, change: [7, {}], 'change.kind': choice }],
  ['xrefs', { address: '0x401020' }, { context_id, address, scope: choice }],
  ['binary_info', {}, { context_id }],
  ['rename_function', { address: '0x401020', name: 'a' }, { context_id, address, name: text() }],
  ['set_comment', { address: '0x401020', text: 'a' }, { context_id, address, text: free() }],
  ['set_highlight', { address: '0x401020', color: 'red' }, { context_id, address, color: choice }],
  ['list_settings', {}, { context_id, changed: flag, query, ...page }],
  ['edit_setting', { name: 'asm.syntax', value: 'intel' }, { context_id, name: ['zz', ...text(128)], value: free(4096) }],
  ['command_help', { query: 'pd' }, { context_id, query: text(512), ...page }],
  ['command', { command: 's' }, { context_id, command: text() }],
];

const beside = [
  ['search_records', { domain: 'functions', query: 'e', continue_from: '0x401020' }, 'continue_from'],
  ['search_records', { domain: 'instructions', query: 'e', function_address: '0x401020', continue_from: '0x401020' }, 'continue_from'],
  ['search_records', { domain: 'functions', query: 'e', function_address: '0x401020' }, 'function_address'],
  ['search_records', { domain: 'functions', query: 'e', whole_file: true }, 'whole_file'],
  ['search_records', { domain: 'instructions', query: 'e', page: 1 }, 'page'],
  ['context_update', { searches: [{ name: 'a', tool: 'search_records', arguments: { domain: 'comments', query: 'e', whole_file: true } }] }, 'whole_file'],
  ['context_update', { searches: [{ name: 'a', tool: 'search_file', arguments: { kind: 'hex', query: '90', float_width: 32 } }] }, 'float_width'],
  ['search_file', { kind: 'hex', query: '90', encoding: 'utf8' }, 'encoding'],
  ['search_file', { kind: 'hex', query: '90', fold_ascii: true }, 'fold_ascii'],
  ['search_file', { kind: 'float', query: '1', int_width: 4 }, 'int_width'],
  ['search_file', { kind: 'int', query: '1', float_width: 32 }, 'float_width'],
  ['search_file', { kind: 'string', query: 'a', big_endian: true }, 'big_endian'],
  ['call_graph', { direction: 'callers' }, 'direction'],
  ['call_graph', { expand: ['0x401020'] }, 'expand'],
  ['compare_contexts', { baseline_id: true, bytes: true, table: 'functions' }, 'table'],
  ['compare_contexts', { baseline_id: true, bytes: true, include_unchanged: true }, 'include_unchanged'],
  ['compare_contexts', { baseline_id: true, current_address: '0x401020', baseline_address: '0x401020', table: 'functions' }, 'table'],
  ['compare_contexts', { baseline_id: true, current_address: '0x401020' }, 'baseline_address'],
  ['compare_contexts', { baseline_id: true, bytes: true, current_address: '0x401020', baseline_address: '0x401020' }, 'bytes'],
  ['export_report', { baseline_revision: 'a' }, 'baseline_id'],
  ['read_format', { address: '0x400000' }, 'address'],
  ['read_format', { name: 'elf_header', source: 'elf64' }, 'address'],
  ['inspect_type', { name: 'ms', category: 'convention', address: '0x401020' }, 'address'],
  ['evaluate_instructions', { address: '0x401020', memory: [{ address: '0x1000', bytes: '9090', size: 1 }] }, 'size'],
  ['evaluate_instructions', { address: '0x401020', memory: [{ address: '0x1000' }] }, 'bytes'],
  ['edit_type', { change: { kind: 'import' } }, 'files'],
  ['edit_type', { change: { kind: 'import', source: 'struct a { int b; };', files: [{ name: 'a.h', text: 'struct a { int b; };' }] } }, 'files'],
  ['edit_flag', { space: 'symbols', change: { kind: 'new-space', name: 'a' } }, 'space'],
  ['edit_flag', { change: { kind: 'remove-space' } }, 'space'],
  ['edit_flag', { change: { kind: 'rename-space', name: 'a' } }, 'space'],
  ['context_create', { path: sample, load_base: '0x1000', target: x86 }, 'load_base'],
  ['context_create', { path: sample, target_from: true, target: x86 }, 'target_from'],
  ['context_export_bundle', { path: 'a.rzdb', format: 'raw', attached: true }, 'attached'],
  ['analysis_start', { depth: 1, passes: ['aac'] }, 'depth'],
];

const paths = ({ properties, anyOf, oneOf, items }, at = '') => [
  ...Object.entries(properties ?? {}).flatMap(([name, inner]) => [at + name, ...paths(inner, at + name + '.')]),
  ...(anyOf ?? oneOf ?? []).flatMap(inner => paths(inner, at)), ...(items ? paths(items, at + '0.') : []),
];
const withValue = (args, path, value) => {
  const next = structuredClone(args);
  const names = path.split('.');
  names.slice(0, -1).reduce((from, name) => from[name], next)[names.at(-1)] = value;
  return next;
};
const ids = /_id$|_revision$|^target_from$/;
const shown = value => { const written = JSON.stringify(value); return written.length > 60 ? written.slice(0, 40) + '… (' + written.length + ')' : written; };

test('an argument that cannot be meant is refused with its name', { skip: needs('RZWEB_WASM_DIR', 'RZWEB_TEST_ELF') }, async t => {
  const { call, client, root } = await workspace(t, true, true);
  const { context_id: open } = await call('context_create', { path: sample });
  await call('analysis_start', { context_id: open, depth: 1 });
  const { tools } = await client.listTools();
  const schemas = new Map(tools.map(tool => [tool.name, tool.inputSchema]));
  const { currentRevisionId } = await call('context_get', { context_id: open });
  const full = (name, args) => {
    const all = 'context_id' in schemas.get(name).properties && !['context_create', 'context_import'].includes(name) ? { context_id: open, ...args } : { ...args };
    for (const key of ['baseline_id', 'project_id', 'target_from']) if (all[key] === true) all[key] = open;
    if (/^a\./.test(all.path) && /export/.test(name)) all.path = join(root, all.path);
    if (/revision$/.test(name)) all.revision_id = currentRevisionId;
    return all;
  };
  const problems = [];
  const refuse = async (name, args, path, value) => {
    const { isError, content: [{ text: answer }] } = await client.callTool({ name, arguments: args }, undefined, { timeout: 300000 });
    const field = path.split('.').filter(part => part !== '0').at(-1);
    const said = answer.replaceAll('\n', ' ').replace(/^.*Invalid arguments for tool \w+: /, '').slice(0, 200);
    const line = `${name} ${path} = ${shown(value)}: ${said}`;
    if (!isError) problems.push('taken   ' + line);
    else if (/not-permitted/.test(answer)) return;
    else if (typeof value === 'string' && value && !ids.test(path) && said.includes(value) || Array.isArray(value) && value[0] === 'zz' && said.includes('zz')) return;
    else if (!new RegExp(`(?<![\\w-])${field}(?![\\w-])`).test(answer.replace(/^.*?for tool \w+/s, ''))) problems.push('unnamed ' + line);
    else if (/Invalid input at/.test(answer)) problems.push('vague   ' + line);
  };
  const rows = new Map(tools.map(({ name }) => [name, new Set()]));
  for (const [name, given, wrong] of table) {
    const args = full(name, given);
    for (const [path, values] of Object.entries(wrong)) {
      rows.get(name).add(path);
      for (const value of values) await refuse(name, withValue(args, path, value), path, value);
    }
    await refuse(name, { ...args, nothing: 1 }, 'nothing', 1);
    if (given.change) await refuse(name, withValue(args, 'change.nothing', 1), 'change.nothing', 1);
  }
  for (const [name, given, field] of beside) await refuse(name, full(name, given), field, given);
  for (const { name, inputSchema } of tools) {
    for (const path of new Set(paths(inputSchema))) if (!rows.get(name).has(path)) problems.push(`no row  ${name} ${path}`);
  }
  assert.deepEqual(problems, []);
});
