import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const entry = process.env.RZWEB_MCP_SERVER ?? fileURLToPath(new URL('../dist/index.js', import.meta.url));

export async function start(t, flags, env) {
  const root = await mkdtemp(join(tmpdir(), 'rzweb-stdio-'));
  const client = new Client({ name: 'stdio', version: '1' });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [entry, ...flags], stderr: 'ignore',
    env: { ...process.env, RZWEB_CONTEXT_DIR: join(root, 'library'), ...env },
  }));
  t.after(async () => {
    await client.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const called = new Set();
  const call = async (name, args = {}, code) => {
    called.add(name);
    const answer = await client.callTool({ name, arguments: args }, undefined, { timeout: 300000 });
    const { text } = answer.content[0];
    assert.equal(Boolean(answer.isError), code !== undefined, name + ': ' + text);
    // engine paths mean nothing to a person. only a command's answer may show one.
    if (name !== 'command') assert.doesNotMatch(text, /(?<![\w.-])\/work\//, name);
    const value = JSON.parse(text);
    if (code !== undefined) assert.equal(value.code, code, name);
    return value;
  };
  return { root, client, call, called };
}
