#!/usr/bin/env node
import path from 'node:path';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { serveInThread, type ThreadOptions } from './engineThread.js';
import { isLoopback } from './loopback.js';
import { readOptions } from './options.js';

// what only some options need is loaded with them, because clients wait for the start.

let given: Map<string, string[]>;

const flag = (name: string): boolean => given.has(name);

const argValue = (name: string): string | undefined => given.get(name)?.[0];

function count(name: string, max: number): number | undefined {
  if (!flag(name)) return undefined;
  const value = Number(argValue(name));
  if (!Number.isInteger(value) || value < 1 || value > max) throw new Error(`${name} needs a number from 1 to ${max}.`);
  return value;
}

function httpPort(): number | null {
  if (!flag('--http')) return null;
  const value = argValue('--http');
  const port = !value ? 8788 : Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('--http needs a port from 0 to 65535.');
  return port;
}

// the page whose tabs may link, without anything behind its path.
function tabPage(): string | null {
  if (!flag('--tab')) return null;
  const without = ['--files', '--plugin', '--allow-write', '--allow-raw', '--keep-revisions', '--storage-budget', '--allow-network', '--debuginfod', '--pdb-server'].filter(flag);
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

// where find_debug_file may ask.
async function symbolServers() {
  const allowed = flag('--allow-network') || process.env.RZWEB_ALLOW_NETWORK === '1';
  const named = ['--debuginfod', '--pdb-server'].find(flag);
  if (!allowed) {
    if (named) throw new Error(`${named} needs --allow-network.`);
    return undefined;
  }
  const { serverAddress, usualServers } = await import('./symbolServers.js');
  const server = (name: string, usual: string) => {
    if (!flag(name)) return usual;
    try {
      return serverAddress(argValue(name) ?? '');
    } catch (error) {
      throw new Error(`${name}: ${(error as Error).message}`);
    }
  };
  return { elf: server('--debuginfod', usualServers.elf), pdb: server('--pdb-server', usualServers.pdb) };
}

// read here once, so a wrong path ends the start.
async function ownPlugins() {
  const paths = given.get('--plugin')?.map(file => file && path.resolve(file));
  if (!paths) return undefined;
  const [{ access }, { requirePluginName }] = await Promise.all([import('node:fs/promises'), import('./ownPlugins.js')]);
  const names = new Set<string>();
  for (const file of paths) {
    if (!file) throw new Error('--plugin needs the path of a file.');
    const name = path.basename(file);
    requirePluginName(name);
    if (names.has(name)) throw new Error(`--plugin names two files ${name}. Give one of them another name.`);
    names.add(name);
    await access(file).catch(error => { throw new Error(`--plugin ${file} cannot be read (${error.code}).`); });
  }
  return paths;
}

async function main(): Promise<void> {
  given = readOptions(process.argv.slice(2), {
    '--files': 'values', '--plugin': 'values', '--allow-write': 'switch', '--allow-raw': 'switch', '--allow-network': 'switch', '--keep-revisions': 'value', '--storage-budget': 'value',
    '--debuginfod': 'value', '--pdb-server': 'value', '--http': 'maybe', '--tab': 'value', '--relay': 'value',
  }, ' RZWEB_CONTEXT_DIR in the environment names the folder of the projects.');
  const page = tabPage();
  const relay = relayAddress();
  const rights = {
    write: flag('--allow-write') || process.env.RZWEB_ALLOW_WRITE === '1',
    raw: flag('--allow-raw') || process.env.RZWEB_ALLOW_RAW === '1',
  };
  const port = httpPort();
  const megabytes = count('--storage-budget', 2 ** 32);
  const limits = { autosaves: count('--keep-revisions', 100), budget: megabytes && megabytes * 2 ** 20 };
  const folders = given.get('--files') ?? process.env.RZWEB_FILES?.split(path.delimiter).filter(Boolean) ?? [];
  const files = folders.length ? await (await import('./fileScope.js')).chosenFolders(folders) : undefined;
  const thread: ThreadOptions = { rights, files, limits, symbols: await symbolServers(), plugins: await ownPlugins() };

  let end: ((reason: string) => Promise<void>) | undefined;
  const serve = async (transport: Transport | Promise<Transport>) => {
    if (!page) return serveInThread(transport, { options: thread });
    const { serveTab } = await import('./tabServer.js');
    const open = relay ? (await import('./tabRelay.js')).openRelay.bind(null, page, relay) : (await import('./tabPort.js')).openPort.bind(null, page);
    end = await serveTab(await transport, open);
  };
  if (page) {
    const leave = () => void end?.('The AI client was closed.').finally(() => process.exit(0));
    process.once('SIGINT', leave).once('SIGTERM', leave);
    if (port === null) process.stdin.once('end', leave);
  }

  if (port !== null) {
    const { serveHttp } = await import('./localHttp.js');
    console.error('rzweb-mcp ' + await serveHttp(port, rights, serve));
    return;
  }

  await serve(import('@modelcontextprotocol/sdk/server/stdio.js').then(({ StdioServerTransport }) => new StdioServerTransport()));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
