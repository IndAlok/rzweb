import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { McpEndpoint, type McpTools } from './host/mcp.js';
import { readBody, Refused, sendError } from './host/web.js';
import { isLoopback } from './loopback.js';
import { errorResult } from './reply.js';
import type { Rights } from './server.js';
import { version } from './tools.js';

const bodyLimit = 4 * 2 ** 20;
// the client decides how long it waits, so use the longest timer.
const patience = { timeout: 2 ** 31 - 1 };

// the owner of a local connection's other end, from /proc/net/tcp and tcp6.
// a closed end has inode 0.
export function holderOf(table: string, port: number, server: number): number | undefined {
  // ipv6-capable programs appear in tcp6 with a mapped address.
  const at = (port: number) => new RegExp('^(?:0000000000000000FFFF0000)?0100007F:' + port.toString(16).padStart(4, '0') + '$', 'i');
  const [client, here] = [at(port), at(server)];
  for (const line of table.split('\n')) {
    const [, near, far, , , , , uid, , inode] = line.trim().split(/\s+/);
    if (inode !== '0' && client.test(near) && here.test(far)) return Number(uid);
  }
  return undefined;
}

// other local users can reach the port too. only linux tells whose connection it is.
async function isOwn({ remotePort, localPort }: Socket) {
  if (process.platform !== 'linux') return true;
  const tables = await Promise.all([readFile('/proc/net/tcp', 'latin1'), readFile('/proc/net/tcp6', 'latin1').catch(() => '')]);
  const holder = holderOf(tables.join('\n'), remotePort!, localPort!);
  return holder === process.getuid!() || holder === 0;
}

// all clients of the port share one engine thread or tab, which takes their calls in turn.
async function sharedTools(serve: (transport: Transport) => Promise<void>) {
  const [near, far] = InMemoryTransport.createLinkedPair();
  await serve(far);
  const client = new Client({ name: 'rzweb-http', title: 'AI client', version });
  await client.connect(near);
  const tools: McpTools<{ id: string; rights: Rights }> = {
    tools: async () => (await client.listTools()).tools,
    prompts: async () => client.getServerCapabilities()?.prompts ? (await client.listPrompts()).prompts : [],
    prompt: (_, name, input) => client.getPrompt({ name, arguments: input }),
    call: (_, name, input, { signal, progress }) =>
      (client.callTool({ name, arguments: input }, undefined, { ...patience, signal, onprogress: progress }) as Promise<CallToolResult>).catch(error => {
        if (signal.aborted) return errorResult('cancelled', 'Stopped.');
        throw error;
      }),
  };
  return { tools, instructions: client.getInstructions() ?? '' };
}

export async function serveHttp(port: number, rights: Rights, serve: (transport: Transport) => Promise<void>): Promise<string> {
  const { tools, instructions } = await sharedTools(serve);
  const mcp = new McpEndpoint(tools, () => instructions, () => 'local');
  const caller = { id: 'local', rights };
  const known = new WeakMap<Socket, Promise<boolean>>();

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const { host, origin } = req.headers;
    // a website can reach this port through the browser, so host and origin must be local.
    if (!isLoopback('http://' + host) || (origin && !isLoopback(origin))) throw new Refused(403, 'not-permitted', 'This server only answers to this computer.');
    if (!await known.get(req.socket)) throw new Refused(403, 'not-permitted', 'This server only answers to the user who started it.');
    if (req.url?.split('?')[0] !== '/mcp') throw new Refused(404, 'not-found', 'The tools are at /mcp.');
    if (req.method !== 'POST') throw new Refused(405, 'unsupported', 'Use POST.', { allow: 'POST' });
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new Refused(415, 'invalid-argument', 'Content-Type has to be application/json.');
    await mcp.handle(req, res, caller, await readBody(req, bodyLimit), async () => {});
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(error => {
      if (!sendError(res, error) && !req.destroyed) console.error(error);
    });
    res.once('finish', () => req.resume());
  });
  // checked on connect, while the other end still exists.
  server.on('connection', socket => {
    const own = isOwn(socket);
    own.catch(() => {});
    known.set(socket, own);
  });
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
}
