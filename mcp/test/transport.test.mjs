import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { withLibraryLock } from '../dist/libraryLock.js';

const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url));

async function serve(t) {
  const root = await mkdtemp(join(tmpdir(), 'rzweb-http-'));
  const child = spawn(process.execPath, [entry, '--http', '0'], {
    env: { ...process.env, RZWEB_CONTEXT_DIR: root }, stdio: ['ignore', 'ignore', 'pipe'],
  });
  t.after(async () => {
    child.kill();
    if (child.exitCode === null) await once(child, 'exit');
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });
  let text = '';
  for await (const chunk of child.stderr) {
    text += chunk;
    const address = text.match(/http:\S+/)?.[0];
    if (address) return new URL(address);
  }
  throw new Error('The server did not start: ' + text);
}

const initialize = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });

async function post(url, headers, body = initialize, path = url.pathname) {
  const req = request({ host: '127.0.0.1', port: url.port, path, method: 'POST', headers: {
    'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers } });
  req.end(body);
  const [res] = await once(req, 'response');
  res.resume();
  await once(res, 'end');
  return res.statusCode;
}

test('http answers local clients and refuses names a website could use', async t => {
  const url = await serve(t);
  const refused = [{ Host: 'evil.example:' + url.port }, { Origin: 'http://evil.example' }, { Origin: 'null' }];
  for (const headers of refused) assert.equal(await post(url, headers), 403, JSON.stringify(headers));
  assert.equal(await post(url, {}, initialize, '/mcpx'), 404);
  assert.equal(await post(url, {}, '{'), 400);
  // the server hangs up before it has read such a body, so only its length is sent.
  assert.equal(await post(url, { 'Content-Length': 5 << 20 }, ' '), 413);
  const client = new Client({ name: 'http', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(url));
  assert.ok((await client.listTools()).tools.length);
  assert.equal(JSON.parse((await client.callTool({ name: 'context_list', arguments: {} })).content[0].text).total, 0);
  await client.close();
});

test('an unusable http port is an error, not a silent stdio server', async () => {
  const child = spawn(process.execPath, [entry, '--http', '70000'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const [code] = await once(child, 'exit');
  assert.equal(code, 1);
});

test('a lock left by a reused pid is reclaimed and a foreign one is explained', async t => {
  const root = await mkdtemp(join(tmpdir(), 'rzweb-lock-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const lock = join(root, '.write-lock');
  const plant = async owner => {
    await mkdir(lock);
    await writeFile(join(lock, 'owner.json'), JSON.stringify({ token: crypto.randomUUID(), ...owner }));
  };
  if (process.platform === 'linux') {
    await plant({ pid: process.pid, host: hostname(), started: '1' });
    assert.equal(await withLibraryLock(root, async () => 'ran', 2000), 'ran');
    assert.deepEqual(await readdir(root), []);
  }
  await plant({ pid: 12345, host: 'elsewhere' });
  await assert.rejects(withLibraryLock(root, async () => {}, 100), error =>
    error.message.includes('process 12345 on elsewhere') && error.message.includes(lock));
});
