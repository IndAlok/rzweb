// the ai clients of scripts/test-link.mjs. the page gives them orders over a loopback port, the answers are those of the sdk.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { json } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [port, page] = process.argv.slice(2);
const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const folder = await mkdtemp(join(tmpdir(), 'rzweb-link-'));
const clients = new Map();

async function start(name, args) {
  const client = new Client({ name: 'pretend', title: name, version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, ...args], stderr: 'ignore', env: { ...process.env, RZWEB_CONTEXT_DIR: join(folder, 'library') } }));
  clients.set(name, client);
}
const call = (client, name, args = {}) => clients.get(client).callTool({ name, arguments: args }, undefined, { timeout: 180_000 });

const orders = {
  start: ({ client }) => start(client, ['--tab', page]),
  tools: async ({ client }) => (await clients.get(client).listTools()).tools.map(({ name }) => name),
  call: ({ client, name, args }) => call(client, name, args),
  end: ({ client }) => clients.get(client).close(),
  // the same calls at a server with a library of its own.
  local: async ({ file, data, calls }) => {
    const path = join(folder, file), answers = [];
    await writeFile(path, Buffer.from(data, 'base64'));
    await start('local', ['--allow-write']);
    const created = JSON.parse((await call('local', 'context_create', { path })).content[0].text), { context_id } = created;
    if (!context_id) throw new Error(created.message);
    await call('local', 'analysis_start', { context_id, depth: 2 });
    for (const [name, args] of calls) answers.push(await call('local', name, { context_id, ...args }));
    await clients.get('local').close();
    return answers;
  },
};

const server = createServer(async (request, response) => {
  response.setHeader('Access-Control-Allow-Origin', new URL(page).origin);
  try {
    const { order, ...rest } = await json(request);
    response.end(JSON.stringify({ value: await orders[order](rest) ?? null }));
  } catch (error) {
    response.end(JSON.stringify({ problem: String(error) }));
  }
});
server.listen(Number(port), '127.0.0.1', () => console.log('ready'));
process.on('SIGTERM', async () => {
  await Promise.allSettled([...clients.values()].map(client => client.close()));
  await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  process.exit();
});
