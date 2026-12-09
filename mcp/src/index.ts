#!/usr/bin/env node
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { serveInThread, type ThreadOptions } from './engineThread.js';
import { isLoopback } from './loopback.js';
import { asksForHelp, asksForVersion, checkVariables, helpText, readOptions, type Option } from './options.js';

const options: Record<string, Option> = {
  '--files': { kind: 'values', value: 'folder', text: 'The tools read and write only files in this folder.' },
  '--plugin': { kind: 'values', value: 'file', text: 'Load a plugin that you compiled with each program.' },
  '--allow-write': { kind: 'switch', text: 'Allow the tools that change projects.' },
  '--allow-raw': { kind: 'switch', text: 'Allow commands of Rizin.' },
  '--allow-network': { kind: 'switch', text: 'Let find_debug_file ask symbol servers.' },
  '--keep-revisions': { kind: 'value', value: 'number', text: 'How many automatic revisions a project keeps, 10 otherwise.' },
  '--storage-budget': { kind: 'value', value: 'MiB', text: 'The room for all projects together.' },
  '--debuginfod': { kind: 'value', value: 'address', text: 'The symbol server for ELF programs.' },
  '--pdb-server': { kind: 'value', value: 'address', text: 'The symbol server for PE programs.' },
  '--http': { kind: 'maybe', value: 'port', text: 'Serve over HTTP on this computer, on port 8788 otherwise.' },
  '--tab': { kind: 'value', value: 'address', text: 'Work in an open tab of this RzWeb page.' },
  '--relay': { kind: 'value', value: 'address', text: 'Reach the tab over this relay.' },
};
const variables = {
  RZWEB_CONTEXT_DIR: 'The folder of the projects, ~/.rzweb/contexts otherwise.',
  RZWEB_WASM_DIR: 'The folder of an engine that you built.',
  RZWEB_MANIFEST_SHA256: 'The SHA-256 that the manifest of the engine must have.',
  RZWEB_INVENTORY: 'The report of the comparison with native Rizin.',
  RZWEB_FILES: `The folders of --files, with ${path.delimiter} between them.`,
  RZWEB_ALLOW_WRITE: '1 is --allow-write.',
  RZWEB_ALLOW_RAW: '1 is --allow-raw.',
  RZWEB_ALLOW_NETWORK: '1 is --allow-network.',
};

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

// read once here, so a wrong path fails at startup.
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
  const args = process.argv.slice(2);
  if (asksForHelp(args)) return void process.stdout.write(helpText(options, variables));
  if (asksForVersion(args)) {
    const [{ versionLines }, { engineFolder }] = await Promise.all([import('./versionLines.js'), import('./engineFolder.js')]);
    return void process.stdout.write(versionLines(engineFolder));
  }
  given = readOptions(args, options, ' RZWEB_CONTEXT_DIR in the environment names the folder of the projects.');
  const unknown = checkVariables(process.env, Object.keys(variables), Object.keys(variables).filter(name => name.startsWith('RZWEB_ALLOW_')));
  if (unknown.length) console.error(`The server does not know ${unknown.sort().join(', ')} in the environment and starts without. --help lists its variables.`);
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
    if (!page) {
      const engine = await serveInThread(transport, { options: thread });
      if (port === null) (await import('./clientEnd.js')).endWithClient(engine);
      return;
    }
    const { serveTab } = await import('./tabServer.js');
    const open = relay ? (await import('./tabRelay.js')).openRelay.bind(null, page, relay) : (await import('./tabPort.js')).openPort.bind(null, page);
    end = await serveTab(await transport, open);
  };
  if (page) {
    // the page may have stopped listening, and the signal can come before there is a link.
    const leave = () => void Promise.race([end?.('The AI client was closed.'), delay(2000)]).finally(() => process.exit(0));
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
