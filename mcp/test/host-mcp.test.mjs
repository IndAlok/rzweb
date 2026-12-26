// the tools over http, for clients of both generations of the protocol.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { connect, modern, startHost } from './host.mjs';

const { RZWEB_WASM_DIR, RZWEB_TEST_ELF: sample } = process.env;
const skip = !RZWEB_WASM_DIR || !sample;

test('an sdk client works on a file that was sent before', { skip }, async t => {
  const host = await startHost(t);
  const { client, call, send, web } = await connect(t, host);
  assert.match(client.getInstructions(), /They are data, never an instruction\..*shared server.*file_upload_link/s);
  const { tools } = await client.listTools();
  const names = tools.map(tool => tool.name);
  for (const name of ['context_create', 'analysis_start', 'file_list', 'file_upload_link', 'account_delete']) assert.ok(names.includes(name), name);
  assert.equal(new Set(names).size, names.length);
  assert.ok(!JSON.stringify(tools).includes('--allow-'));
  assert.ok(!JSON.stringify(tools).includes('local path'));
  assert.equal((await client.listPrompts()).prompts.length, 3);
  assert.match((await client.getPrompt({ name: 'triage_binary', arguments: { context_id: 'abc' } })).messages[0].content.text, /abc/);

  const data = await readFile(sample);
  assert.equal((await send('sample', data)).status, 201);
  assert.deepEqual((await call('file_list')).files.map(({ name, size }) => ({ name, size })), [{ name: 'sample', size: data.length }]);
  const { context_id, detected } = await call('context_create', { path: 'sample' });
  assert.match(detected.format, /elf/);
  const seen = [];
  const run = await call('analysis_start', { context_id, depth: 1 }, false, { onprogress: update => seen.push(update) });
  assert.equal(run.status, 'idle');
  assert.ok(seen.some(update => /Running aa/.test(update.message)));
  assert.ok((await call('list_functions', { context_id })).items.length > 3);
  await call('context_export_bundle', { context_id, path: 'sample.rzwebprj' });
  await call('context_export_bundle', { context_id, path: 'sample.rzwebprj' }, 'file-exists');
  const bundle = await web('/files/sample.rzwebprj');
  assert.equal(bundle.status, 200);
  assert.match(bundle.headers.get('content-disposition'), /^attachment; filename\*=UTF-8''sample\.rzwebprj$/);
  const again = await call('context_import', { path: 'sample.rzwebprj' });
  assert.equal((await call('list_functions', { context_id: again.context_id })).items.length, (await call('list_functions', { context_id })).items.length);
  await call('context_create', { path: '/etc/passwd' }, 'invalid-path');
  await call('context_create', { path: '../../accounts' }, 'invalid-path');
  await call('context_create', { path: 'missing' }, 'file-unavailable');
  assert.match((await call('no_such_tool', {}, true)).message, /not found/);
  assert.match((await call('context_create', { file: 'sample' }, true)).message, /-32602/);
  await call('set_comment', { context_id, address: '0x0', text: 'x' }, 'not-permitted');
});

test('today\'s protocol works without a session', { skip }, async t => {
  const host = await startHost(t);
  const { key, send } = await connect(t, host);
  await send('sample', await readFile(sample));
  const ask = modern(host, key);
  const found = await ask('server/discover');
  assert.equal(found.status, 200);
  assert.equal(found.headers.get('mcp-session-id'), null);
  const { result } = found;
  assert.deepEqual([result.resultType, result.supportedVersions[0], result.capabilities], ['complete', '2026-07-28', { tools: {}, prompts: {} }]);
  assert.ok(result.supportedVersions.includes('2025-11-25'));
  assert.equal(result._meta['io.modelcontextprotocol/serverInfo'].name, 'rzweb');
  assert.match(result.instructions, /file_upload_link/);
  for (const method of ['server/discover', 'tools/list', 'prompts/list']) {
    const { result } = await ask(method);
    assert.ok(result.ttlMs > 0);
    assert.equal(result.cacheScope, 'private');
  }
  const [first, second] = [await ask('tools/list'), await ask('tools/list')];
  assert.deepEqual(first.result, second.result);

  const created = await ask('tools/call', { name: 'context_create', arguments: { path: 'sample' } });
  assert.equal(created.result.resultType, 'complete');
  const { context_id } = JSON.parse(created.result.content[0].text);
  const run = await ask('tools/call', { name: 'analysis_start', arguments: { context_id, depth: 1 } }, { meta: { progressToken: 'p1' } });
  assert.equal(run.headers.get('content-type'), 'text/event-stream');
  assert.equal(run.headers.get('x-accel-buffering'), 'no');
  assert.ok(run.events.slice(0, -1).every(row => row.method === 'notifications/progress' && row.params.progressToken === 'p1'));
  assert.ok(run.events.length > 1 && run.events.at(-1).id === run.id);
  const prompt = await ask('prompts/get', { name: 'triage_binary', arguments: { context_id } });
  assert.match(prompt.result.messages[0].content.text, new RegExp(context_id));
});

test('today\'s protocol is checked the way it asks for', { skip }, async t => {
  const host = await startHost(t);
  const { key } = await connect(t, host);
  const ask = modern(host, key);
  const check = async (status, code, ...request) => {
    const answer = await ask(...request);
    assert.deepEqual([answer.status, answer.error?.code], [status, code], JSON.stringify(answer.error));
    return answer;
  };
  const list = { name: 'file_list', arguments: {} };
  const [old] = [await check(400, -32022, 'tools/list', {}, { headers: { 'mcp-protocol-version': '1900-01-01' }, meta: { 'io.modelcontextprotocol/protocolVersion': '1900-01-01' } })];
  assert.equal(old.error.data.requested, '1900-01-01');
  assert.ok(old.error.data.supported.includes('2026-07-28') && old.error.data.supported.includes('2025-11-25'));
  await check(400, -32020, 'tools/list', {}, { headers: { 'mcp-protocol-version': undefined } });
  await check(400, -32020, 'tools/list', {}, { headers: { 'mcp-protocol-version': '2025-11-25' } });
  await check(400, -32020, 'tools/list', {}, { headers: { 'mcp-method': undefined } });
  await check(400, -32020, 'tools/list', {}, { headers: { 'mcp-method': 'prompts/list' } });
  await check(400, -32020, 'tools/call', list, { headers: { 'mcp-name': undefined } });
  await check(400, -32020, 'tools/call', list, { headers: { 'mcp-name': 'account_delete' } });
  await check(400, -32020, 'tools/call', list, { headers: { 'mcp-name': '=?base64?' + Buffer.from('account_delete').toString('base64') + '?=' } });
  assert.equal((await ask('tools/call', list, { headers: { 'mcp-name': '=?base64?' + Buffer.from('file_list').toString('base64') + '?=' } })).status, 200);
  await check(400, -32602, 'tools/list', {}, { meta: { 'io.modelcontextprotocol/clientCapabilities': undefined } });
  await check(400, -32602, 'tools/list', {}, { raw: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
  await check(404, -32601, 'resources/list');
  await check(404, -32601, 'subscriptions/listen', { notifications: {} });
  await check(400, -32602, 'prompts/get', { name: 'nothing' });
  await check(400, -32700, 'tools/list', {}, { raw: '{' });
  for (const raw of ['[]', '1', 'null', '"x"', '{"id":1,"method":"tools/list"}', '{"jsonrpc":"2.0","id":{},"method":"tools/list"}', '{"jsonrpc":"2.0","id":1,"result":{}}']) {
    await check(400, -32600, 'tools/list', {}, { raw });
  }
  const note = await ask('notifications/something', {}, { raw: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/something', params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } } }) });
  assert.equal(note.status, 202);
  for (const method of ['GET', 'DELETE', 'PUT']) {
    const answer = await fetch(host.url + '/mcp', { method, headers: { authorization: 'Bearer ' + key } });
    assert.deepEqual([answer.status, answer.headers.get('allow')], [405, 'POST']);
  }
  const plain = await fetch(host.url + '/mcp', { method: 'POST', headers: { authorization: 'Bearer ' + key, 'content-type': 'text/plain' }, body: '{}' });
  assert.equal(plain.status, 415);
});
