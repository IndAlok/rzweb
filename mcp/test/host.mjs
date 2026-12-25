// starts the hosted server the way it is started on a machine, and talks to it like its clients do.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { newKey } from '../dist/host/accountKey.js';

const entry = fileURLToPath(new URL('../dist/host/index.js', import.meta.url));

export async function startHost(t, config = {}, { store, env = {}, args = [] } = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'rzweb-host-'));
  store ??= join(folder, 'store');
  const file = join(folder, 'config.json');
  await writeFile(file, JSON.stringify({ listen: 0, store, ...config, limits: { disk_reserve_mb: 0, ...config.limits } }));
  const child = spawn(process.execPath, [...args, entry, '--config', file], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const log = [];
  let errors = '';
  child.stderr.on('data', text => { errors += text; });
  const lines = createInterface(child.stdout);
  lines.on('line', line => log.push(line));
  const ended = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await ended;
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });
  while (!log.some(line => line.includes('"started"'))) {
    const [ending] = await Promise.race([once(lines, 'line').then(() => []), ended.then(() => [true])]);
    if (ending) throw new Error('The server did not start. ' + errors);
  }
  const { listen, address } = JSON.parse(log.find(line => line.includes('"started"')));
  const url = `http://127.0.0.1:${listen}`;
  return { url, address, store, folder, child, log, ended, errors: () => errors };
}

// one account and its client.
export async function connect(t, host, { key = newKey(), token = key, name = 'test', from } = {}) {
  const auth = { authorization: 'Bearer ' + token, ...from && { 'x-real-ip': from } };
  const client = new Client({ name, version: '1' });
  const transport = new StreamableHTTPClientTransport(new URL(host.url + '/mcp'), { requestInit: { headers: auth } });
  await client.connect(transport);
  t.after(() => client.close().catch(() => {}));
  const web = async (path, options = {}) => {
    const { headers, ...rest } = options;
    const response = await fetch(host.url + path, { ...rest, headers: { ...auth, ...headers } });
    const text = await response.text();
    return { status: response.status, headers: response.headers, text, json: () => JSON.parse(text) };
  };
  async function call(name, args = {}, failure = false, options = {}) {
    const response = await client.callTool({ name, arguments: args }, undefined, { timeout: 300_000, ...options });
    const text = response.content[0].text;
    assert.equal(Boolean(response.isError), Boolean(failure), name + ': ' + text.slice(0, 2000));
    const value = text.startsWith('MCP error') ? { message: text } : JSON.parse(text);
    if (typeof failure === 'string') assert.equal(value.code, failure, text);
    return value;
  }
  return { key, client, transport, call, web, send: (name, body) => web('/files/' + encodeURIComponent(name), { method: 'PUT', body }) };
}

// a request of the protocol as it is today: no session, everything in the request itself.
export function modern(host, token) {
  let last = 0;
  return async (method, params = {}, { headers = {}, meta = {}, abilities = {}, signal, raw } = {}) => {
    const id = ++last;
    const field = name => 'io.modelcontextprotocol/' + name;
    const named = { 'tools/call': params.name, 'prompts/get': params.name, 'resources/read': params.uri }[method];
    const response = await fetch(host.url + '/mcp', {
      method: 'POST', signal,
      headers: Object.fromEntries(Object.entries({
        authorization: 'Bearer ' + token, 'content-type': 'application/json', accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2026-07-28', 'mcp-method': method, ...named !== undefined && { 'mcp-name': named }, ...headers,
      }).filter(([, value]) => value !== undefined)),
      body: raw ?? JSON.stringify({ jsonrpc: '2.0', id, method, params: { ...params, _meta: {
        [field('protocolVersion')]: '2026-07-28', [field('clientInfo')]: { name: 'modern', version: '1' }, [field('clientCapabilities')]: abilities, ...meta,
      } } }),
    });
    const text = await response.text();
    const events = (response.headers.get('content-type') ?? '').startsWith('text/event-stream')
      ? text.split('\n\n').filter(part => part.startsWith('event: message\ndata: ')).map(part => JSON.parse(part.slice('event: message\ndata: '.length))) : [];
    const message = events.length ? events.at(-1) : text ? JSON.parse(text) : undefined;
    return { status: response.status, headers: response.headers, events, id, ...message };
  };
}
