#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { chosenFolders } from './fileScope.js';
import { serveInThread, type ThreadOptions } from './engineThread.js';
import { openPort } from './tabPort.js';
import { openRelay } from './tabRelay.js';
import { serveTab } from './tabServer.js';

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

// the page whose tabs may link, without anything behind its path.
function tabPage(): string | null {
  if (!flag('--tab')) return null;
  const without = ['--files', '--allow-write', '--allow-raw', '--keep-revisions', '--storage-budget'].filter(flag);
  if (without.length) throw new Error(`${without.join(', ')} cannot be used with --tab. The page asks for changes and keeps the project.`);
  const value = argValue('--tab');
  if (!value || !/^https?:\/\//.test(value) || !URL.canParse(value)) throw new Error('--tab needs the address of the RzWeb page, such as https://rzweb.example/.');
  const { origin, pathname } = new URL(value);
  return origin + pathname;
}

function relayAddress(): string | null {
  if (!flag('--relay')) return null;
  const value = argValue('--relay')?.replace(/\/+$/, '');
  if (!flag('--tab')) throw new Error('--relay goes together with --tab.');
  if (!value || !URL.canParse(value) || !(value.startsWith('wss://') || (value.startsWith('ws://') && isLoopback(value)))) throw new Error('--relay needs an address that begins with wss://.');
  return value;
}

async function main(): Promise<void> {
  const page = tabPage();
  const relay = relayAddress();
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

  let end: ((reason: string) => Promise<void>) | undefined;
  const serve = async (transport: Transport) => {
    if (page) end = await serveTab(transport, attach => relay ? openRelay(page, relay, attach) : openPort(page, attach));
    else await serveInThread(transport, { options });
  };
  if (page) {
    const leave = () => void end?.('The AI client was closed.').finally(() => process.exit(0));
    process.once('SIGINT', leave).once('SIGTERM', leave);
    if (port === null) process.stdin.once('end', leave);
  }

  if (port !== null) {
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID() });
    await serve(transport);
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

  await serve(new StdioServerTransport());
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
