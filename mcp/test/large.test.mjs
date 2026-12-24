// reports that are larger than one reply or one command result.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { program } from './program.mjs';
import { start } from './stdio.mjs';

const skip = !process.env.RZWEB_WASM_DIR;

test('a program with 20,000 functions is analyzed, saved and listed by page', { skip, timeout: 300000 }, async t => {
  const { root, call } = await start(t, []);
  const path = join(root, 'many');
  const count = 20000;
  await writeFile(path, program(count));
  const { context_id } = await call('context_create', { path });
  const job = await call('analysis_start', { context_id, depth: 1 });
  assert.deepEqual([job.phases, job.functions], [['aa'], count]);
  const saved = await call('context_get', { context_id });
  assert.deepEqual([saved.job, saved.achievedDepth, saved.revisions.length], ['idle', 1, 1]);

  const last = await call('list_functions', { context_id, offset: count - 1, limit: 2 });
  assert.equal(last.total, count);
  assert.deepEqual(last.items.map(row => row.address), ['0x' + (0x401000 + (count - 1) * 16).toString(16)]);
  assert.equal((await call('list_functions', { context_id, query: 'work_19998_' })).total, 1);
  assert.equal((await call('search_records', { context_id, domain: 'functions', query: 'work_19998_' })).total, 1);
  const { summary } = await call('function_briefing', { context_id, address: last.items[0].address });
  assert.match(summary.name, /work_19999_/);
});

test('a string report over 16 MiB can be paged and searched', { skip, timeout: 300000 }, async t => {
  const { root, client, call } = await start(t, ['--allow-raw']);
  const path = join(root, 'words');
  const count = 80000;
  await writeFile(path, Array.from({ length: count }, (_, i) => ('word' + i + '_').padEnd(120, 'x')).join('\0'));
  const { context_id } = await call('context_create', { path });
  const page = await call('list_strings', { context_id, offset: count - 1, limit: 5 });
  assert.deepEqual([page.total, page.items.length], [count, 1]);
  assert.match(page.items[0].string, /^word79999_x+$/);
  assert.equal((await call('list_records', { context_id, table: 'izzj', query: 'word7999' })).total, 11);
  const second = await call('search_records', { context_id, domain: 'strings', query: 'word7999', page: 1, limit: 4 });
  assert.deepEqual([second.total, ...second.hits.map(row => row.label.slice(0, 10))],
    [11, 'word79993_', 'word79994_', 'word79995_', 'word79996_']);

  // the client drops the connection when one line reaches 10 mib.
  const reply = await client.callTool({ name: 'command', arguments: { context_id, command: 'izzj' } }, undefined, { timeout: 300000 });
  const { output, outputBytes, truncated } = JSON.parse(reply.content[0].text);
  assert.deepEqual([reply.isError, truncated], [true, true]);
  assert.ok(outputBytes > 16 * 1024 * 1024 && output.length > 1024 * 1024);
  assert.equal((await call('analysis_status', { context_id })).live, true);
});
