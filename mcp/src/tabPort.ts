import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { linkTo, messageLimit, proofOf, type Wire } from './tabLink.js';
import type { Door } from './tabServer.js';

const shown = /^Proof ([\w-]{36})\.([\da-f]{64})$/;

async function bodyOf(req: IncomingMessage) {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    if ((size += part.length) > messageLimit) return null;
    parts.push(part);
  }
  return Buffer.concat(parts).toString();
}

export async function openPort(page: string, attach: (wire: Wire) => void): Promise<Door> {
  const { origin } = new URL(page);
  const fresh = () => randomBytes(32).toString('base64url');
  let secret = fresh();
  let tab: { id: string; wire: Wire; close(): void } | null = null;

  const enter = (req: IncomingMessage, res: ServerResponse, hello: string, proof: string) => {
    const id = randomBytes(16).toString('hex');
    const done = () => {
      if (tab?.id !== id) return false;
      tab = null;
      clearInterval(beat);
      secret = fresh();
      return true;
    };
    const wire: Wire = {
      send: text => { res.write(text + '\n'); },
      close: () => { if (done()) res.end(); },
      onmessage: () => {}, onclose: () => {},
    };
    tab = { id, wire, close: wire.close };
    // webkit delivers the end of a long message only when more follows.
    const beat = setInterval(() => res.write('\n'), 500);
    res.on('close', () => { if (done()) wire.onclose('The tab was closed.'); });
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    // webkit 2.52 holds back the first 512 bytes until more arrive.
    wire.send(JSON.stringify({ tab: id, proof }).padEnd(1024));
    attach(wire);
    wire.onmessage(hello);
  };

  const http = createServer(async (req, res) => {
    const { port } = http.address() as AddressInfo;
    // drain first: closing with unread bytes can lose the answer.
    const refuse = (status: number, text: string) => { req.resume(); res.writeHead(status, { 'Content-Type': 'text/plain' }).end(text); };
    // a website can reach this port through the browser. only the page from the command line is allowed.
    if (req.headers.host !== '127.0.0.1:' + port || req.headers.origin !== origin) return refuse(403, 'forbidden');
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'authorization, content-type, rzweb-tab',
        'Access-Control-Max-Age': '600', 'Access-Control-Allow-Private-Network': 'true',
      }).end();
      return;
    }
    if (req.method !== 'POST' || (req.url !== '/tab' && req.url !== '/tab/message')) return refuse(404, 'not found');
    const [, nonce = '', proof = ''] = shown.exec(req.headers.authorization ?? '') ?? [];
    const [expected, own] = await Promise.all([proofOf('tab', port, secret, nonce), proofOf('client', port, secret, nonce)]);
    // 2^256 cannot be guessed, so no rate limit, which any local program could use to lock out the right tab.
    if (!proof || !timingSafeEqual(Buffer.from(proof), Buffer.from(expected))) return refuse(403, 'wrong link');
    if (req.url === '/tab' ? tab : tab?.id !== req.headers['rzweb-tab']) return refuse(409, 'another tab');
    const body = await bodyOf(req).catch(() => undefined);
    if (body === undefined) return;
    if (body === null) return refuse(413, 'too large');
    if (req.url === '/tab') {
      // two tabs may have sent theirs at once.
      if (tab) return refuse(409, 'another tab');
      return enter(req, res, body, own);
    }
    if (!tab || tab.id !== req.headers['rzweb-tab']) return refuse(409, 'the link has ended');
    tab.wire.onmessage(body);
    res.writeHead(204).end();
  });
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(0, '127.0.0.1', resolve);
  });
  return {
    link: async () => linkTo(page, { way: 'near', port: (http.address() as AddressInfo).port, secret }),
    close: () => new Promise(resolve => { http.close(() => resolve()); http.closeIdleConnections(); }),
  };
}
