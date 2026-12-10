import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { workspace } from './client.mjs';
import { needs } from './needs.mjs';

const { RZWEB_TEST_ELF: sample } = process.env;
const address = '0x401020';
const change = (kind, more) => ({ address, change: { kind, ...more } });

// tools that list or read functions and references, with the calls that find none.
const asks = {
  list_functions: [{}],
  list_records: [{ table: 'axlj' }, { table: 'aclj' }, { table: 'axlj', query: 'main' }],
  export_table: [{ table: 'axlj', path: 'references.json' }],
  function_briefing: [{ address }],
  decompile: [{ address }],
  disasm: [{ address }],
  function_graph: [{ address }],
  call_graph: [{}, { address }],
  search_records: ['functions', 'references', 'instructions'].map(domain => ({ domain, query: 'main' })),
  xrefs: [{ address }, { address, scope: 'function' }],
  describe_location: [{ address, kind: 'function' }],
  compare_contexts: [{ current_address: address, baseline_address: address }],
  rename_function: [{ address, name: 'start' }],
  edit_function_analysis: [
    change('rename-variable', { name: 'a', next: 'b' }), change('variable-type', { name: 'a', type: 'int' }), change('convention', { name: 'ms' }), change('resize', { end: '0x401030' }),
    change('reanalyze'), change('add-block', { address, size: 4 }), change('remove-block', { address }), change('no-return', { value: true }), change('recover-variables'), change('remove'),
    change('prototype', { returns: 'int', parameters: [] }),
  ],
  apply_signatures: [{ path: 'names.pat' }],
};
// tools whose answer does not come from functions or references.
const others = `
  runtime_info runtime_inventory list_formats context_list context_update context_delete storage_report context_get list_members propose_targets context_create context_import
  context_checkpoint context_restore_revision context_fork context_start_again context_pin_revision context_close context_export_bundle analysis_start analysis_status analysis_cancel
  export_report list_flags edit_flag list_strings read_bytes checksum search_file debug_companion_records project_files attach_file load_registers search_yara link_library detach_file
  source_lines evaluate_instructions inspect_type read_format edit_type edit_typed_address edit_mapping decode_overrides edit_decode_overrides binary_info set_comment set_highlight
  list_settings edit_setting command_help command`.trim().split(/\s+/);

test('a tool that needs an analysis says so, and does not answer with nothing', { skip: needs('RZWEB_WASM_DIR', 'RZWEB_TEST_ELF') }, async t => {
  const { call, client, root } = await workspace(t, true, true);
  const { context_id } = await call('context_create', { path: sample });
  const names = (await client.listTools()).tools.map(({ name }) => name);
  assert.deepEqual(names.filter(name => name !== 'find_debug_file' && !(name in asks) && !others.includes(name)), [], 'a tool without a row');
  const signatures = join(root, 'names.pat');
  await writeFile(signatures, '554889E5B800000000C3................................ 00 0000 000A :0000 named\n---\n');
  await call('attach_file', { context_id, path: signatures, role: 'data', as: 'names.pat' });
  const problems = [];
  const ask = async (name, args) => {
    const { isError, content: [{ text }] } = await client.callTool({ name, arguments: { context_id, ...args, ...(args.path && name === 'export_table' && { path: join(root, args.path) }),
      ...(name === 'compare_contexts' && { baseline_id: context_id }) } }, undefined, { timeout: 300000 });
    const { code, state, message = '', detail = '' } = JSON.parse(text);
    return { said: isError ? code : state, text: message + detail, line: `${name} ${JSON.stringify(args)}: ${text.replace(/\s+/g, ' ').slice(0, 200)}` };
  };
  for (const [name, calls] of Object.entries(asks)) for (const args of calls) {
    const { said, text, line } = await ask(name, args);
    if (said !== 'not-analyzed' || !/Analyze (?:it|the file) first\./.test(text)) problems.push(line);
  }
  assert.deepEqual(problems, []);
  assert.equal(JSON.parse(await readFile(join(root, 'references.json'), 'utf8')).rows.length, 0);

  await call('analysis_start', { context_id, depth: 1 });
  for (const [name, calls] of Object.entries(asks)) for (const args of calls) {
    const { said, line } = await ask(name, 'address' in args ? { ...args, address: '0x10' } : args);
    if (said === 'not-analyzed') problems.push(line);
  }
  assert.deepEqual(problems, []);
});
