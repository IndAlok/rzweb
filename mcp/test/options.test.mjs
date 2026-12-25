// what a server does with an option or an argument that it does not know.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { start } from './stdio.mjs';

const entry = file => fileURLToPath(new URL('../dist/' + file, import.meta.url));

async function ends(t, file, args) {
  const root = await mkdtemp(join(tmpdir(), 'rzweb-options-'));
  const child = spawn(process.execPath, [entry(file), ...args], { env: { ...process.env, RZWEB_CONTEXT_DIR: join(root, 'projects'), HOME: root }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(async () => { child.kill(); await rm(root, { recursive: true, force: true }); });
  let text = '';
  child.stderr.on('data', data => { text += data; });
  const [code] = await once(child, 'close');
  assert.equal(code, 1, args.join(' '));
  assert.deepEqual(await readdir(root), [], 'nothing is stored');
  return text;
}

test('the local server names an option that it cannot use', async t => {
  for (const [args, words] of [
    [['--library', '/some/folder'], /^Unknown option --library\. The options are --files, .*RZWEB_CONTEXT_DIR/],
    [['--storage-buget', '5'], /^Unknown option --storage-buget\. Did you mean --storage-budget\?$/m],
    [['--allow-write', '--alow-raw'], /--alow-raw\. Did you mean --allow-raw\?/],
    [['/some/folder'], /^Unknown option \/some\/folder\./],
    [['--allow-write', 'yes'], /^Unknown option yes\./],
    [['--files=/some/folder'], /Write --files and its value with a space/],
    [['--allow-write=0'], /--allow-write takes no value/],
    [['--files', '--allow-write'], /--files needs a folder/],
    [['--storage-budget', '5', '--storage-budget', '6'], /--storage-budget is given twice/],
    [['--keep-revisions'], /--keep-revisions needs a number/],
  ]) assert.match(await ends(t, 'index.js', args), words);
});

test('the online server names an option that it cannot use', async t => {
  for (const [args, words] of [
    [['--confg', 'server.json'], /^Unknown option --confg\. Did you mean --config\?/],
    [['server.json'], /^Unknown option server\.json\. The options are --config\./],
    [['--config'], /--config needs a file/],
  ]) assert.match(await ends(t, 'host/index.js', args), words);
});

test('a tool names an argument that it does not know, and takes what clients add around the call', { skip: !process.env.RZWEB_WASM_DIR }, async t => {
  const { client } = await start(t, []);
  const refused = await client.callTool({ name: 'context_list', arguments: { filtre: 'x' } });
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /Unrecognized key: "filtre"/);
  assert.ok(!(await client.callTool({ name: 'context_list', arguments: {}, _meta: { 'example.com/from': 'test' } })).isError);
});
