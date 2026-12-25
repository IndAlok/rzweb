// a project edited in the browser goes through the local server and back without losing anything.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { readProject, writeProject } from '../dist/projectBundle.js';
import { FileBytes } from '../dist/fileBytes.js';
import { decodeExtras, encodeExtras } from '../dist/projectExtras.js';
import { wantedDebug } from '../dist/debugMatch.js';

const { RZWEB_WASM_DIR, RZWEB_TEST_ELF: sample } = process.env;

test('hands the original, undo list, notes, bookmarks and records of the debug file of an edited project back on export', {
  skip: !RZWEB_WASM_DIR || !sample, timeout: 300000,
}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'rzweb-package-'));
  const client = new Client({ name: 'package', version: '1' });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [fileURLToPath(new URL('../dist/index.js', import.meta.url))], stderr: 'ignore',
    env: { ...process.env, RZWEB_CONTEXT_DIR: join(root, 'library') },
  }));
  t.after(async () => {
    await client.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const call = async (name, args) => {
    const answer = await client.callTool({ name, arguments: args });
    return { failed: !!answer.isError, ...JSON.parse(answer.content[0].text) };
  };

  const original = new Uint8Array(await readFile(sample));
  const image = original.slice();
  const offset = image.length - 1;
  image[offset] ^= 255;
  const edits = { index: 1, edits: [{ offset, before: original.slice(offset), after: image.slice(offset) }] };
  // records from before they described their file.
  const lines = [{ addr: 4096, file: '/src/tiny.c', line: 3, column: 0 }];
  const debug = {
    fileName: 'tiny.debug', identity: { source: 'GNU build ID', expectedName: null, buildId: wantedDebug(FileBytes.of(original)).id },
    reports: { ixfj: ['/src/tiny.c'], ixj: lines, isj: [] },
  };
  const workspace = { original, edits, notes: 'key at 0x40\nключ', tags: ['shared'], bookmarks: [{ address: 4096, name: 'start' }], debug };
  const section = encodeExtras({ ...workspace, original: FileBytes.of(original) }, FileBytes.of(image));
  const originalHash = createHash('sha256').update(original).digest('hex');
  const first = join(root, 'unedited.rzwebprj');
  const opened = await call('context_create', { path: sample });
  assert.equal((await call('context_export_bundle', { context_id: opened.context_id, path: first })).failed, false);
  const { rzdb, metadata } = await readProject(new Uint8Array(await readFile(first)));

  const input = join(root, 'edited.rzwebprj');
  await writeFile(input, await writeProject('правка', image, rzdb, { ...metadata, originalHash }, section));
  const { context_id } = await call('context_import', { path: input });
  assert.equal((await call('context_get', { context_id })).notes, workspace.notes);
  const read = await call('debug_companion_records', { context_id });
  assert.deepEqual([read.failed, read.fileName, read.items], [false, 'tiny.debug', lines]);
  const copy = await call('context_fork', { context_id });
  for (const id of [context_id, copy.id]) {
    const output = join(root, id + '.rzwebprj');
    assert.equal((await call('context_export_bundle', { context_id: id, path: output })).failed, false);
    const project = await readProject(new Uint8Array(await readFile(output)));
    assert.deepEqual(project.binary, image);
    assert.equal(project.metadata.originalHash, originalHash);
    const { original: base, edits: undo, notes, tags, bookmarks, debug } = await decodeExtras(project, FileBytes.of(project.binary));
    assert.deepEqual({ original: base.whole(), edits: undo, notes, tags, bookmarks, debug }, workspace);
  }

  const broken = section.slice(0, -1);
  await writeFile(input, await writeProject('broken', image, rzdb, { ...metadata, originalHash }, broken));
  const refused = await call('context_import', { path: input });
  assert.equal(refused.code, 'import-failed');
  assert.match(JSON.stringify(refused), /invalid workspace data/);
});
