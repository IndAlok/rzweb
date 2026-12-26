import { once } from 'node:events';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, onTestFinished, test } from 'vitest';
import { proofOf } from '../../../../mcp/src/tabLink';
import { openWire } from '../wires';

const secret = 's'.repeat(43);
type Answer = (port: number, nonce: string) => string | Promise<string>;

// plays the program that listens on the port of the link.
async function program(answer: Answer) {
  const heard: string[] = [];
  const server = createServer(async (req: IncomingMessage, res) => {
    let body = '';
    for await (const part of req) body += part;
    heard.push(req.url + ' ' + JSON.stringify(req.headers) + body);
    if (req.url !== '/tab') return void res.writeHead(204).end();
    const nonce = /^Proof ([\w-]{36})\./.exec(req.headers.authorization ?? '')?.[1] ?? '';
    res.writeHead(200).write(await answer((server.address() as AddressInfo).port, nonce) + '\n');
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  onTestFinished(() => { server.closeAllConnections(); server.close(); });
  const { port } = server.address() as AddressInfo;
  return { heard, open: () => openWire({ way: 'near', port, secret }, 'hello', new AbortController().signal) };
}

test('the client that has the secret gets the messages, and the secret is in none of them', async () => {
  const { heard, open } = await program(async (port, nonce) => JSON.stringify({ tab: 'one', proof: await proofOf('client', port, secret, nonce) }));
  (await open()).send('an answer');
  await expect.poll(() => heard).toHaveLength(2);
  expect(heard[1]).toContain('an answer');
  expect(heard.join()).not.toContain(secret);
});

test.each<[string, Answer]>([
  ['shows nothing', () => '{"tab":"one"}'],
  ['sends the proof of the page back', async (port, nonce) => JSON.stringify({ tab: 'one', proof: await proofOf('tab', port, secret, nonce) })],
  ['has the proof of another connection', async port => JSON.stringify({ tab: 'one', proof: await proofOf('client', port, secret, 'n'.repeat(36)) })],
  ['is no client at all', () => '<!doctype html>'],
])('a program that %s does not get the link', async (_, answer) => {
  const { heard, open } = await program(answer);
  await expect(open()).rejects.toThrow('Another program answered in place of the AI client');
  expect(heard).toHaveLength(1);
  expect(heard.join()).not.toContain(secret);
});
