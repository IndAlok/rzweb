// an SDK client of an in-process server with its own library.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { WasmEngine } from '../dist/engine.js';
import { diskFiles } from '../dist/fileScope.js';
import { createRzwebMcpServer } from '../dist/server.js';
import { DiskContextStore } from '../dist/store.js';

const { RZWEB_WASM_DIR } = process.env;
export const version = RZWEB_WASM_DIR && JSON.parse(readFileSync(join(RZWEB_WASM_DIR, 'manifest.json'), 'utf8')).version;
// some answers of rizin 0.10 differ from those of 0.9.
export const later = Boolean(version && !version.startsWith('0.9.'));

export async function workspace(t, allowWrite = false, allowRaw = false, limits) {
  const root = await mkdtemp(join(tmpdir(), 'rzweb-mcp-'));
  const store = new DiskContextStore(root, limits);
  const engine = new WasmEngine();
  const server = createRzwebMcpServer({ store, engine, rights: { write: allowWrite, raw: allowRaw }, files: diskFiles() });
  const client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  t.after(async () => {
    await client.close();
    await server.close();
    engine.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });
  async function call(name, args, failure = false) {
    const response = await client.callTool({ name, arguments: args }, undefined, { timeout: 300000 });
    assert.equal(Boolean(response.isError), failure, response.content[0].text);
    return JSON.parse(response.content[0].text);
  }
  return { root, store, engine, call, client };
}
