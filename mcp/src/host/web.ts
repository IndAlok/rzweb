import type { IncomingMessage, ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import { pipeline } from 'node:stream/promises';
import { codeOf, ToolError, type ErrorCode } from '../toolError.js';

const statuses: Partial<Record<ErrorCode, number>> = {
  busy: 429, cancelled: 499, 'damaged-project': 500, failed: 500, 'file-exists': 409, 'file-unavailable': 404, 'not-found': 404, 'not-permitted': 403, 'over-limit': 429, 'storage-full': 507, 'too-large': 413, unavailable: 503,
};

// an answer that ends a request before its work is done.
export class Refused extends Error {
  constructor(readonly status: number, readonly code: ErrorCode, message: string, readonly headers: Record<string, string> = {}) {
    super(message);
  }
}

export function send(res: ServerResponse, status: number, body: string | Uint8Array, type: string, headers: Record<string, string> = {}) {
  if (res.headersSent || res.destroyed) return void res.destroy();
  res.writeHead(status, { 'cache-control': 'no-store', 'content-type': type, ...headers }).end(body);
}

export const sendJson = (res: ServerResponse, status: number, value: object, headers?: Record<string, string>) =>
  send(res, status, JSON.stringify(value), 'application/json', headers);

// reads on only as fast as the visitor takes it, so that a slow one keeps no more than a piece in memory.
export async function sendStream(res: ServerResponse, content: Iterable<Uint8Array> | NodeJS.ReadableStream, headers: Record<string, string | number>, change?: NodeJS.ReadWriteStream) {
  res.writeHead(200, { 'cache-control': 'no-store', 'content-type': 'application/octet-stream', 'x-content-type-options': 'nosniff', ...headers });
  await (change ? pipeline(content, change, res) : pipeline(content, res)).catch((error: NodeJS.ErrnoException) => {
    // the visitor left.
    if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw error;
  });
}

// true for an error that is no surprise.
export function sendError(res: ServerResponse, error: unknown): boolean {
  if (error instanceof Refused) sendJson(res, error.status, { code: error.code, message: error.message }, error.headers);
  else if (error instanceof ToolError) sendJson(res, statuses[error.code] ?? 400, { code: error.code, message: error.message });
  else {
    sendJson(res, 500, { code: codeOf(error), message: 'The server failed to answer this request.' });
    return false;
  }
  return true;
}

// reads on after an error, so that the answer can still be sent.
const chunksOf = (req: IncomingMessage) => req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>;

const tooLong = () => new Refused(413, 'too-large', 'This request is too large.');

// a body that has to be here soon and in one piece.
export async function readBody(req: IncomingMessage, limit: number, seconds = 30): Promise<string> {
  if (Number(req.headers['content-length'] ?? 0) > limit) throw tooLong();
  const chunks: Buffer[] = [];
  let size = 0;
  const timer = setTimeout(() => req.destroy(new Error('slow')), seconds * 1000);
  try {
    for await (const chunk of chunksOf(req)) {
      if ((size += chunk.length) > limit) throw tooLong();
      chunks.push(chunk);
    }
  } finally {
    clearTimeout(timer);
  }
  return Buffer.concat(chunks).toString();
}

export async function readFields(req: IncomingMessage, limit = 64 * 1024): Promise<Record<string, unknown>> {
  const text = await readBody(req, limit);
  if (/^application\/x-www-form-urlencoded\b/i.test(req.headers['content-type'] ?? '')) return Object.fromEntries(new URLSearchParams(text));
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value === 'object' && value && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // told below.
  }
  throw new Refused(400, 'invalid-argument', 'The body has to be a JSON object or a form.');
}

// the bytes of an upload. it may take long as long as it moves.
export async function* arriving(req: IncomingMessage, slowest = 8 * 1024, patience = 30_000): AsyncGenerator<Uint8Array> {
  const begun = Date.now();
  let size = 0;
  let timer = setTimeout(() => {}, 0);
  const wait = () => {
    clearTimeout(timer);
    timer = setTimeout(() => req.destroy(new Error('slow')), patience);
  };
  try {
    wait();
    for await (const chunk of chunksOf(req)) {
      wait();
      size += chunk.length;
      const seconds = (Date.now() - begun) / 1000;
      if (seconds > 60 && size / seconds < slowest) throw new Refused(408, 'cancelled', 'This upload is too slow.');
      yield chunk;
    }
  } finally {
    clearTimeout(timer);
  }
}

// who is asking, kept in memory only and only to count. the owner of an ipv6 address has all 2^64 of its network.
export class Visitors {
  private counts = new Map<string, { count: number; until: number }>();
  private readonly held = new Map<string, number>();

  constructor(private readonly header: string | undefined) {}

  of(req: IncomingMessage) {
    const given = this.header === undefined ? undefined : req.headers[this.header];
    const address = (typeof given === 'string' ? given.trim() : req.socket.remoteAddress ?? '').replace(/^::ffff:(?=\d+\.)/i, '');
    if (isIP(address) !== 6) return address;
    const [head, tail] = address.split('::');
    const groups = head.split(':');
    const missing = tail === undefined ? 0 : 8 - groups.length - tail.split(':').length;
    return [...groups, ...Array<string>(Math.max(0, missing)).fill('0'), ...(tail ?? '').split(':')].slice(0, 4).map(group => group.replace(/^0+(?=.)/, '') || '0').join(':');
  }

  // counts one more and tells whether it is still within the limit. one customer can have the 65536 networks of a /48, which together get as much as so many networks.
  allow(req: IncomingMessage, what: string, most: number, seconds: number, networks = 4): boolean {
    const network = this.of(req);
    return this.count(`${what} ${network}`, most, seconds)
      && (!network.includes(':') || this.count(`${what} ${network.split(':').slice(0, 3).join(':')}`, most * networks, seconds));
  }

  private count(name: string, most: number, seconds: number): boolean {
    const now = Date.now();
    let row = this.counts.get(name);
    if (!row || row.until <= now) this.counts.set(name, row = { count: 0, until: now + seconds * 1000 });
    return ++row.count <= most;
  }

  // counts the bytes of a request until it is answered. false when this visitor has too many here already.
  hold(req: IncomingMessage, res: ServerResponse, size: number, most: number): boolean {
    const name = this.of(req);
    const held = (this.held.get(name) ?? 0) + size;
    if (held > most) return false;
    this.held.set(name, held);
    res.once('close', () => {
      const left = this.held.get(name)! - size;
      if (left) this.held.set(name, left);
      else this.held.delete(name);
    });
    return true;
  }

  forget(now = Date.now()) {
    for (const [name, { until }] of this.counts) if (until <= now) this.counts.delete(name);
  }
}
