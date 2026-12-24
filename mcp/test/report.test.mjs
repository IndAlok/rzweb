// the report of what people added to a project: each comment, bookmark and name with its place.
import assert from 'node:assert/strict';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { elf } from '../../scripts/known-builds.mjs';
import { readProject, writeProject } from '../dist/projectBundle.js';
import { encodeExtras } from '../dist/projectExtras.js';
import { workspace } from './client.mjs';

const skip = !process.env.RZWEB_WASM_DIR;
const notes = '# \u00dcber\n```\nfenced\n```\n| a | b |';
const comment = 'gr\u00f6\u00dfer | `als`\nzweite Zeile \u{1d6fc}';

// a switch with four cases and its table behind it. rizin comments the section and the switch itself.
const place = at => Buffer.from(BigUint64Array.of(BigInt(at)).buffer).toString('hex');
const program = table => Buffer.from(elf([
  ['_start', 'call:pick 89c7 b83c000000 0f05'],
  ['pick', '83ff03 7721 89f8 ff24c5' + place(table).slice(0, 8) + ' b801000000c3 b802000000c3 b803000000c3 b804000000c3 31c0c3'],
  ...(table === 0x401040 ? [] : [['extra', '31c0c3']]),
  ['table', [0x40101e, 0x401024, 0x40102a, 0x401030].map(place).join('')],
]));

test('a report lists what people added and what is at each place', { skip, timeout: 300000 }, async t => {
  const { root, call } = await workspace(t, true);
  const open = async (name, data) => {
    await writeFile(join(root, name), data);
    const { context_id } = await call('context_create', { path: join(root, name) });
    await call('analysis_start', { context_id, depth: 2 });
    return context_id;
  };
  const old = await open('old', program(0x401040));
  const empty = await call('export_report', { context_id: old });
  assert.deepEqual([empty.rows, empty.manifest.rows, empty.manifest.notes], [[], 0, undefined]);

  const first = await open('new', program(0x401050));
  await call('rename_function', { context_id: first, address: '0x401010', name: 'choose' });
  await call('context_update', { context_id: first, notes });
  // bookmarks are set in the browser and come with a project file.
  const file = join(root, 'marked.rzwebprj');
  await call('context_export_bundle', { context_id: first, path: file });
  const { name, binary, rzdb, metadata } = await readProject(await readFile(file));
  await writeFile(file, await writeProject(name, binary, rzdb, metadata,
    encodeExtras({ notes, bookmarks: [{ address: 0x401024, name: 'zweiter Fall' }] }, binary)));
  const { context_id } = await call('context_import', { path: file });
  await call('set_comment', { context_id, address: '0x401015', text: comment });
  await call('set_comment', { context_id, address: '0x401050', text: 'where each case starts' });
  await call('set_comment', { context_id, address: '0x500000', text: 'nothing is mapped here' });
  await call('edit_decode_overrides', { context_id, address: '0x401050', change: { kind: 'mark-items', size: 8, count: 4 } });

  const { manifest, rows } = await call('export_report', { context_id });
  assert.deepEqual(rows, [
    { kind: 'Function name', address: '0x401010', text: 'choose', function: 'choose', section: '.text+0x10', fileOffset: 0x1010, instruction: 'cmp edi, 0x03' },
    { kind: 'Comment', address: '0x401015', text: comment, function: 'choose+0x5', section: '.text+0x15', fileOffset: 0x1015, instruction: 'mov eax, edi' },
    { kind: 'Bookmark', address: '0x401024', text: 'zweiter Fall', function: 'choose+0x14', section: '.text+0x24', fileOffset: 0x1024, instruction: 'mov eax, 0x02' },
    { kind: 'Comment', address: '0x401050', text: 'where each case starts', section: '.text+0x50', fileOffset: 0x1050, instruction: rows[3].instruction },
    { kind: 'Comment', address: '0x500000', text: 'nothing is mapped here' },
  ]);
  for (const { address, instruction } of rows.slice(0, 4)) {
    assert.equal((await call('disasm', { context_id, address, count: 1 })).rows[0].text, instruction);
  }
  assert.match(rows[3].instruction, /^\.int64 /);
  assert.deepEqual([manifest.table, manifest.rows, manifest.notes, manifest.project.name], ['Findings', 5, notes, 'new']);
  assert.match(manifest.project.sha256, /^[0-9a-f]{64}$/);

  const write = async (path, more) => {
    const { files } = await call('export_report', { context_id, path: join(root, path), ...more });
    return Promise.all(files.map(file => readFile(file, 'utf8')));
  };
  assert.deepEqual(JSON.parse((await write('a.json'))[0]), { manifest, rows });
  const [markdown] = await write('a.md');
  assert.ok(markdown.startsWith('# Findings\n\n- File: `new`, '));
  assert.ok(markdown.includes('\n## Notes\n\n````\n' + notes + '\n````\n'), markdown);
  assert.ok(markdown.includes('| `Comment` | `0x401015` | `` gr\u00f6\u00dfer \\| `als` ``<br>`zweite Zeile \u{1d6fc}` | `choose+0x5` | `mov eax, edi` | `.text+0x15` | `0x1015` |\n'), markdown);
  assert.ok(!markdown.includes(root), 'the report names a local folder');
  assert.equal(await write('b.md').then(([text]) => text), markdown);

  // the table moved by 16 bytes, which changes the comment of rizin at the switch and is no difference of the comments.
  const compared = await call('export_report', { context_id, baseline_id: old });
  assert.deepEqual(compared.rows, rows);
  const { comparison } = compared;
  assert.deepEqual([comparison.manifest.baseline.name, comparison.manifest.project.name, comparison.manifest.table], ['old', 'new', 'Analysis differences']);
  assert.deepEqual(comparison.rows.filter(row => row.table === 'comments').map(row => [row.status, row.current.address, row.current.data]),
    [['added', '0x401015', {}], ['added', '0x401050', {}], ['added', '0x500000', {}]]);
  assert.equal(comparison.manifest.rows, comparison.rows.length);
  const texts = await write('c.csv', { baseline_id: old });
  assert.deepEqual((await readdir(root)).filter(name => name.includes('.csv')).sort(), ['c-comparison.csv', 'c-comparison.csv.manifest.json', 'c.csv', 'c.csv.manifest.json']);
  assert.match(texts[0], /^"Kind","Address",/);
  assert.match(texts[2], /^"Records","Status",/);
  const [both] = await write('c.md', { baseline_id: old });
  assert.ok(both.includes('\n# Analysis differences\n\n- Baseline: `old`, '), both);

  const refused = async (input, code) => assert.equal((await call('export_report', { context_id, ...input }, true)).code, code);
  await refused({ path: join(root, 'a.txt') }, 'invalid-path');
  await refused({ baseline_id: 'none' }, 'not-found');
  await refused({ baseline_revision: 'none' }, 'invalid-comparison');
});

test('a report of a raw image has file offsets and no sections', { skip }, async t => {
  const { root, call } = await workspace(t, true);
  const path = join(root, 'image');
  await writeFile(path, Buffer.from('31c0ffc0c3'.padEnd(64, '90'), 'hex'));
  const { context_id } = await call('context_create', { path, target: { arch: 'x86', bits: 64, bigEndian: false, base: '0x42000' } });
  await call('edit_function_analysis', { context_id, address: '0x42000', change: { kind: 'create', name: 'start' } });
  await call('set_comment', { context_id, address: '0x42002', text: 'counts up' });
  const { rows } = await call('export_report', { context_id });
  assert.deepEqual(rows, [
    { kind: 'Function name', address: '0x42000', text: 'start', function: 'start', fileOffset: 0, instruction: 'xor eax, eax' },
    { kind: 'Comment', address: '0x42002', text: 'counts up', function: 'start+0x2', fileOffset: 2, instruction: 'inc eax' },
  ]);
});
