import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import path from 'node:path';
import { inventoryPath, type WasmEngine } from './engine.js';
import { Members } from './members.js';
import { outsideFetch } from './outsideFetch.js';
import { ANALYZE_FUNCTION_PROMPT, FIND_VULNS_PROMPT, TRIAGE_PROMPT } from './prompts.js';
import { readSavedAnalysis } from './snapshotWorker.js';
import type { DiskContextStore } from './store.js';
import { createTools, hexAddress, instructions, version, type ToolOptions } from './tools.js';

export type { Rights, StopSignal, Wording } from './tools.js';
export type ServerOptions = Omit<ToolOptions, 'platform' | 'store' | 'engine'> & { store: DiskContextStore; engine: WasmEngine };

export function createRzwebMcpServer(options: ServerOptions): McpServer {
  const server = new McpServer({ name: 'rzweb', version }, { instructions: instructions(options) });
  const tools = createTools({
    ...options,
    platform: {
      about: { node: process.version, system: process.platform + ' ' + process.arch },
      inventory: Boolean(inventoryPath()),
      path, members: new Members(), readSaved: (input, signal) => readSavedAnalysis(input, signal, options.engine.shared),
      pause: () => new Promise(resolve => setImmediate(resolve)),
      fetch: outsideFetch,
    },
  });
  for (const [name, { description, inputSchema, annotations, run }] of tools) server.registerTool(name, { description, inputSchema, annotations }, run);

  server.registerPrompt(
    'triage_binary',
    { description: 'Guided first-pass triage of a context', argsSchema: { context_id: z.string() } },
    ({ context_id }) => ({
      messages: [{ role: 'user', content: { type: 'text', text: TRIAGE_PROMPT.replaceAll('{context_id}', context_id) } }],
    })
  );

  server.registerPrompt(
    'analyze_function',
    { description: 'Analyze a specific function in a context', argsSchema: { context_id: z.string(), address: hexAddress } },
    ({ context_id, address }) => ({
      messages: [{
        role: 'user',
        content: {
          type: 'text',
          text: ANALYZE_FUNCTION_PROMPT.replaceAll('{context_id}', context_id).replaceAll('{address}', address),
        },
      }],
    })
  );

  server.registerPrompt(
    'find_vulnerabilities',
    { description: 'Hunt for common vulnerability patterns', argsSchema: { context_id: z.string() } },
    ({ context_id }) => ({
      messages: [{ role: 'user', content: { type: 'text', text: FIND_VULNS_PROMPT.replaceAll('{context_id}', context_id) } }],
    })
  );

  return server;
}
