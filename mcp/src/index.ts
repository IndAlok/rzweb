#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { chosenFolders } from './fileScope.js';
import { serveInThread, type ThreadOptions } from './engineThread.js';

function flag(name: string): boolean {
  return process.argv.includes(name);
}

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  if (index === -1) return undefined;
  return process.argv[index + 1];
}

function count(name: string, max: number): number | undefined {
  if (!flag(name)) return undefined;
  const value = Number(argValue(name));
  if (!Number.isInteger(value) || value < 1 || value > max) throw new Error(`${name} needs a number from 1 to ${max}.`);
  return value;
}

function httpPort(): number | null {
  if (!flag('--http')) return null;
  const value = argValue('--http');
  const port = !value || value.startsWith('--') ? 8788 : Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('--http needs a port from 0 to 65535.');
  return port;
}

function isLoopback(url: string): boolean {
  try {
    return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  const rights = {
    write: flag('--allow-write') || process.env.RZWEB_ALLOW_WRITE === '1',
    raw: flag('--allow-raw') || process.env.RZWEB_ALLOW_RAW === '1',
  };
  const port = httpPort();
  const megabytes = count('--storage-budget', 2 ** 32);
  const limits = { autosaves: count('--keep-revisions', 100), budget: megabytes && megabytes * 2 ** 20 };
  const named = process.argv.flatMap((arg, i, all) => arg === '--files' ? [all[i + 1]] : []);
  const files = await chosenFolders(named.length ? named : process.env.RZWEB_FILES?.split(path.delimiter).filter(Boolean) ?? []);
  const options: ThreadOptions = { rights, files, limits };

  if (port !== null) {
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID() });
    await serveInThread(transport, { options });
    const http = createServer(async (req, res) => {
      const { host, origin } = req.headers;
      // a website can reach this port through the user's browser, so both names must be local.
      if (!isLoopback('http://' + host) || (origin && !isLoopback(origin))) {
        res.writeHead(403).end('forbidden');
      } else if (req.url?.split('?')[0] !== '/mcp') {
        res.writeHead(404).end('not found');
      } else {
        await transport.handleRequest(req, res);
      }
    });
    http.listen(port, '127.0.0.1', () => {
      const { port } = http.address() as AddressInfo;
      console.error(`rzweb-mcp http://127.0.0.1:${port}/mcp`);
    });
    return;
  }

  await serveInThread(new StdioServerTransport(), { options });
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
