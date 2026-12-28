import type { IncomingMessage, ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import { pipeline } from 'node:stream/promises';
import { codeOf, ToolError, type ErrorCode } from '../toolError.js';

const statuses: Partial<Record<ErrorCode, number>> = {
  busy: 429, cancelled: 499, 'damaged-project': 500, failed: 500, 'file-exists': 409, 'file-unavailable': 404, 'not-found': 404, 'not-permitted': 403, 'over-limit': 429, 'storage-full': 507, 'too-large': 413, unavailable: 503,
};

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

// a minute plus a second per 8 kb, as for uploads.
export function mustLeave(res: ServerResponse, size: number) {
  const timer = setTimeout(() => res.destroy(), 60_000 + size / 8);
  res.once('close', () => clearTimeout(timer));
}

// reads only as fast as the visitor takes it, so a slow one holds one piece.
export async function sendStream(res: ServerResponse, content: Iterable<Uint8Array> | NodeJS.ReadableStream, size: number, headers: Record<string, string | number>, change?: NodeJS.ReadWriteStream) {
  mustLeave(res, size);
  res.writeHead(200, { 'cache-control': 'no-store', 'content-type': 'application/octet-stream', 'x-content-type-options': 'nosniff', ...headers });
  await (change ? pipeline(content, change, res) : pipeline(content, res)).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw error;
  });
}

export function sendError(res: ServerResponse, error: unknown): boolean {
  if (error instanceof Refused) sendJson(res, error.status, { code: error.code, message: error.message }, error.headers);
  else if (error instanceof ToolError) sendJson(res, statuses[error.code] ?? 400, { code: error.code, message: error.message });
  else {
    sendJson(res, 500, { code: codeOf(error), message: 'The server failed to answer this request.' });
    return false;
  }
  return true;
}

// keeps the request open after an error, so the answer can still be sent.
const chunksOf = (req: IncomingMessage) => req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>;

const tooLong = () => new Refused(413, 'too-large', 'This request is too large.');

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

// an upload may take long as long as it moves.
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

// a /48 has 65536 networks, so limit it as that many networks together.
export const customerOf = (network: string) => network.includes(':') ? network.split(':').slice(0, 3).join(':') : network;

const crowded = () => new Refused(429, 'busy', 'Too many requests from your network are open at the same time. Try again when some of them have ended.', { 'retry-after': '10' });

// kept in memory, only to count. an ipv6 user has all 2^64 addresses of a network.
export class Visitors {
  private counts = new Map<string, { count: number; until: number }>();
  private readonly held = new Map<string, number>();
  private readonly open = new Map<ServerResponse, string>();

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

  allow(req: IncomingMessage, what: string, most: number, seconds: number, networks = 4, amount = 1): boolean {
    const now = Date.now();
    const rows = this.namesOf(req, what).map((name, i) => {
      let row = this.counts.get(name);
      if (!row || row.until <= now) this.counts.set(name, row = { count: 0, until: now + seconds * 1000 });
      return { row, limit: i ? most * networks : most };
    });
    if (rows.some(({ row, limit }) => row.count + amount > limit)) return false;
    for (const { row } of rows) row.count += amount;
    return true;
  }

  private namesOf(req: IncomingMessage, what: string) {
    const network = this.of(req);
    return (network.includes(':') ? [network, customerOf(network)] : [network]).map(whose => `${what} ${whose}`);
  }

  private giveBack(req: IncomingMessage, what: string, amount = 1) {
    for (const row of this.namesOf(req, what).map(name => this.counts.get(name))) if (row) row.count = Math.max(0, row.count - amount);
  }

  // only what was taken counts for the day. refused or incomplete uses have their own limit.
  async take<T>(req: IncomingMessage, what: string, uses: { what: string; most: number; networks?: number; amount?: number }[], full: string, add: () => Promise<T>): Promise<T> {
    const refused = 'refused ' + what;
    if (!this.allow(req, refused, 100, 3600)) {
      throw new Refused(429, 'busy', 'Your network has sent too many requests that the server could not take. Try again in an hour.', { 'retry-after': '3600' });
    }
    const counted: typeof uses = [];
    try {
      for (const use of uses) {
        if (!this.allow(req, use.what, use.most, 24 * 3600, use.networks, use.amount)) throw new ToolError('busy', full);
        counted.push(use);
      }
      const taken = await add();
      this.giveBack(req, refused);
      return taken;
    } catch (error) {
      for (const { what, amount } of counted) this.giveBack(req, what, amount);
      throw error;
    }
  }

  // when all places are taken, the customer with the most requests waiting on their sender
  // loses the oldest. a customer with as many gets none.
  enter(res: ServerResponse, places: number) {
    const customer = customerOf(this.of(res.req));
    if (this.open.size >= places) {
      const waiting = new Map<string, ServerResponse[]>();
      for (const [other, whose] of this.open) {
        if (other.req.complete && !other.writableLength) continue;
        const own = waiting.get(whose);
        if (own) own.push(other);
        else waiting.set(whose, [other]);
      }
      const largest = [...waiting.values()].reduce((most, own) => own.length > most.length ? own : most, []);
      if (largest.length <= (waiting.get(customer)?.length ?? 0) + 1) throw crowded();
      this.open.delete(largest[0]);
      sendError(largest[0], crowded());
    }
    this.open.set(res, customer);
    res.once('close', () => this.open.delete(res));
  }

  hold(req: IncomingMessage, res: ServerResponse, size: number, most: number, all: number): boolean {
    const network = this.of(req);
    const rows: [string, number][] = [[network, most]];
    if (network.includes(':')) rows.push([customerOf(network), most * 2]);
    // small requests always find room, whatever large ones take.
    if (size > 64 * 1024) rows.push(['all', all]);
    if (rows.some(([name, limit]) => (this.held.get(name) ?? 0) + size > limit)) return false;
    for (const [name] of rows) this.held.set(name, (this.held.get(name) ?? 0) + size);
    res.once('close', () => {
      for (const [name] of rows) {
        const left = this.held.get(name)! - size;
        if (left) this.held.set(name, left);
        else this.held.delete(name);
      }
    });
    return true;
  }

  forget(now = Date.now()) {
    for (const [name, { until }] of this.counts) if (until <= now) this.counts.delete(name);
  }
}
