import { chmodSync, constants, rmSync } from 'node:fs';
import fs from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createGzip } from 'node:zlib';
import { distribution } from '../engine.js';
import { runtimeKey } from '../stages.js';
import { ToolError } from '../toolError.js';
import { dataNote } from '../tools.js';
import { readKey } from './accountKey.js';
import { Accounts } from './accounts.js';
import type { Config } from './config.js';
import { Engines } from './engines.js';
import { Grants, type App } from './grants.js';
import { Jobs, readPlan } from './jobs.js';
import { Links } from './links.js';
import { McpEndpoint } from './mcp.js';
import { Pages } from './pages.js';
import { SharedProjects } from './shared.js';
import { scopes, SignIn } from './signIn.js';
import { AccountFiles, accountOf } from './space.js';
import { accountState, deleteAccount, downloadLink, HostTools, type Caller, type Host } from './tools.js';
import { arriving, mustLeave, readBody, readFields, Refused, sendError, sendJson, sendStream, Visitors } from './web.js';
import { hostedWording } from './wording.js';

const jsonLimit = 5 * 2 ** 20;
const heldLimit = 8 * jsonLimit;
const heldByAll = 4 * heldLimit;
const hour = 3_600_000;

const instructions = 'RzWeb analyses programs with Rizin. Open or create a context, then call analysis_start and wait. Read tools take context_id. ' + dataNote;

type Handler = (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<void>;

function log(event: string, facts: object = {}) {
  console.log(JSON.stringify({ at: new Date().toISOString(), event, ...facts }));
}

const where = (error: unknown) => error instanceof Error
  ? { error: error.name, code: (error as { code?: string }).code, stack: error.stack?.split('\n').filter(line => /^\s+at /.test(line)).slice(0, 4).map(line => line.trim()) } : { error: typeof error };

export async function startHost(config: Config) {
  const { engine, listen, origins, space, idleDays, emptyDays } = config;
  const accounts = new Accounts(config.store, space, idleDays, emptyDays);
  let address = config.address ?? '';
  const engines = new Engines(config.engines, () => ({ address, idleDays }), engine);
  const links = new Links();
  const jobs = new Jobs(config.store, space, config.jobs, engines);
  const shared = new SharedProjects(config.store, config.shared);
  const grants = new Grants(accounts);
  const visitors = new Visitors(config.visitorHeader);
  const pages = new Pages(() => address, config);
  const signIn = new SignIn(() => address, accounts, grants, pages, config.client_documents, begin);
  const host: Host = { get address() { return address; }, accounts, engines, links };
  const tools = new HostTools(host);
  const mcp = new McpEndpoint(tools, () => instructions + hostedWording(address, idleDays).about, (use, text) => accounts.mark(use, text));
  const uploads = new Map<string, number>();
  let closing = false;

  async function callerOf(req: IncomingMessage): Promise<Caller> {
    const visitor = visitors.of(req);
    const metadata = `Bearer resource_metadata="${address}/.well-known/oauth-protected-resource/mcp", scope="${scopes[0]}"`;
    const given = bearer(req);
    if (!given) throw new Refused(401, 'not-permitted', 'Sign in, or send the key of an account as "Authorization: Bearer <key>".', { 'www-authenticate': metadata });
    const secret = readKey(given);
    if (secret) {
      const { id, key } = accountOf(secret);
      if (await accounts.exists(id)) await accounts.use(id);
      return { id, space: accounts.space(id, key), rights: await accounts.rights(id), visitor, withKey: true };
    }
    const owner = await grants.check(given);
    if (!owner) {
      if (!visitors.allow(req, 'refused', 300, 60)) throw new Refused(429, 'busy', 'Too many requests with a wrong key.', { 'retry-after': '60' });
      throw new Refused(401, 'not-permitted', given.startsWith('rzw_') ? 'This key has a typing mistake.' : 'This sign-in has ended or was taken back.',
        { 'www-authenticate': metadata + ', error="invalid_token"' });
    }
    await accounts.use(owner.account);
    return { id: owner.account, space: accounts.space(owner.account, owner.key), rights: owner.rights, visitor, withKey: false };
  }

  async function ownerOf(req: IncomingMessage) {
    const caller = await callerOf(req);
    if (!caller.withKey) throw new Refused(403, 'not-permitted', 'This needs the key of the account. A sign-in of an app is not enough.');
    return caller;
  }

  // anyone can make accounts, so limit them per visitor and day.
  async function begin(req: IncomingMessage, id: string) {
    if (await accounts.exists(id)) return;
    if (!visitors.allow(req, 'account', config.accountsPerDay, 24 * 3600, 1)) {
      throw new ToolError('busy', 'Too many new accounts from your network today. Use a key that you have, or come back tomorrow.');
    }
    await accounts.create(id);
  }

  async function receive(req: IncomingMessage, caller: Pick<Caller, 'id' | 'space'>, name: string, replace?: boolean) {
    const size = sizeOf(req);
    const running = uploads.get(caller.id) ?? 0;
    if (running >= 3) throw new Refused(429, 'busy', 'Three files of this account are on their way already.');
    uploads.set(caller.id, running + 1);
    try {
      return { name: await new AccountFiles(caller.space).put(name, size, arriving(req), replace), size };
    } finally {
      const left = uploads.get(caller.id)! - 1;
      if (left) uploads.set(caller.id, left);
      else uploads.delete(caller.id);
    }
  }

  async function sendFile(res: ServerResponse, { space }: Pick<Caller, 'space'>, name: string) {
    const file = await new AccountFiles(space).read(name);
    try {
      await sendStream(res, file.pieces(), file.size, {
        'content-length': file.size,
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, letter => '%' + letter.charCodeAt(0).toString(16))}`,
      });
    } finally {
      file.close();
    }
  }

  const fileName = (text: string) => {
    try {
      return decodeURIComponent(text);
    } catch {
      throw new Refused(400, 'invalid-name', 'The name of the file is not encoded correctly.');
    }
  };

  // a job's address is its only secret.
  const job: Handler = async (req, res, { pathname, searchParams }) => {
    const [, id, part] = /^\/jobs(?:\/([\w-]+)(\/result)?)?$/.exec(pathname) ?? [];
    if (!id) {
      if (pathname !== '/jobs') throw notFound();
      if (req.method !== 'POST') throw notAllowed('POST');
      const plan = readPlan(searchParams.get('plan') ?? '');
      const size = sizeOf(req);
      return sendJson(res, 201, await visitors.take(req, 'job', [{ what: 'job', most: config.jobsPerDay }],
        'Your network has sent as many programs as the server takes in a day. Analyze in the browser, or come back tomorrow.',
        () => jobs.add(visitors.of(req), plan, size, arriving(req))));
    }
    if (req.method === 'DELETE' && !part) {
      await jobs.end(id);
      return sendJson(res, 200, { ok: true });
    }
    if (req.method !== 'GET') throw notAllowed(part ? 'GET' : 'GET, DELETE');
    if (!part) return sendJson(res, 200, jobs.about(id));
    const file = await jobs.result(id);
    await sendStream(res, file.pieces(), file.size, { 'content-encoding': 'gzip' }, createGzip()).finally(() => file.close());
  };

  const project: Handler = async (req, res, { pathname, searchParams }) => {
    const [, id] = /^\/links(?:\/([\w-]+))?$/.exec(pathname) ?? [];
    if (!id) {
      if (pathname !== '/links') throw notFound();
      if (req.method !== 'POST') throw notAllowed('POST');
      const size = sizeOf(req);
      // a link lasts up to 30 days. a 40th of the room per day means one network never fills it.
      const { one, all } = config.shared;
      const uses = [{ what: 'link', most: config.sharedPerDay }, ...size <= one ? [{ what: 'link bytes', most: Math.max(one, all / 40), networks: 1, amount: size }] : []];
      return sendJson(res, 201, await visitors.take(req, 'link', uses,
        'Too many links from your network today. Come back tomorrow, or save the project to a file and send that.',
        () => shared.add(Number(searchParams.get('days')), size, arriving(req))));
    }
    if (req.method === 'DELETE') {
      await shared.remove(id, bearer(req) ?? '');
      return sendJson(res, 200, { ok: true });
    }
    if (req.method !== 'GET') throw notAllowed('GET, DELETE');
    const { data, size, until } = await shared.read(id);
    await sendStream(res, data, size, { 'content-length': size, expires: until.toUTCString() });
  };

  const files: Handler = async (req, res, { pathname }) => {
    const caller = await ownerOf(req);
    const own = new AccountFiles(caller.space);
    const name = pathname.slice('/files/'.length);
    if (!name) {
      if (req.method !== 'GET') throw notAllowed('GET');
      const { files: rows, damaged } = await own.list();
      return sendJson(res, 200, { files: rows, damaged, ...await accountState(host, caller) });
    }
    switch (req.method) {
      case 'PUT':
        await begin(req, caller.id);
        return sendJson(res, 201, await receive(req, caller, fileName(name)));
      case 'GET': return sendFile(res, caller, fileName(name));
      // a page cannot send the key when the browser saves a file, so it asks for a link first.
      case 'POST': return sendJson(res, 200, { link: await downloadLink(host, caller, fileName(name)) });
      case 'DELETE':
        await own.remove(fileName(name));
        return sendJson(res, 200, { ok: true });
      default: throw notAllowed('GET, PUT, POST, DELETE');
    }
  };

  // a browser has to belong to the account before it may send.
  const link: Handler = async (req, res, { pathname }) => {
    const [, token, name] = /^\/files\/link\/([\w-]+)(?:\/(.*))?$/.exec(pathname) ?? [];
    const download = links.find('download', token ?? '');
    if (download && req.method === 'GET') return sendFile(res, download, download.name!);
    const upload = links.find('upload', token ?? '');
    if (!upload) throw new Refused(404, 'not-found', 'This link has ended. Ask the app for a new one.');
    const known = signIn.browserOf(req) === upload.account;
    switch (req.method) {
      case 'GET': return pages.upload(res, { known, name: upload.name, until: upload.until });
      case 'POST': {
        const { id } = await ownerOf(req);
        if (id !== upload.account) throw new Refused(403, 'not-permitted', 'This link was made for another account. Send nothing here unless you know whose it is.');
        return sendJson(res, 200, { ok: true }, { 'set-cookie': signIn.cookie(id) });
      }
      case 'PUT': {
        if (req.headers.origin !== undefined && !known) throw new Refused(403, 'not-permitted', 'This browser does not belong to the account of the link. Open the link again.');
        if (upload.taken) throw new Refused(409, 'busy', 'A file is on its way through this link already.');
        upload.taken = true;
        try {
          // only the account owner decides. an app needs write rights.
          const received = await receive(req, { id: upload.account, space: upload.space }, upload.name ?? (fileName(name ?? '') || 'file'), known || upload.replaces);
          links.finish(upload, received);
          return sendJson(res, 201, received);
        } finally {
          upload.taken = false;
        }
      }
      default: throw notAllowed('GET, POST, PUT');
    }
  };

  const account: Handler = async (req, res, { pathname }) => {
    if (req.method === 'GET' && pages.script(res, pathname)) return;
    if (pathname === '/account' && wantsPage(req)) return pages.account(res);
    const caller = await ownerOf(req);
    const [, app] = /^\/account\/apps\/([0-9a-f]{32})$/.exec(pathname) ?? [];
    const rightsIn = async () => {
      const { write, commands } = await readFields(req);
      if (typeof write !== 'boolean' || typeof commands !== 'boolean') throw new Refused(400, 'invalid-argument', 'write and commands have to be true or false.');
      return { write, raw: commands };
    };
    const shown = ({ rights: { write, raw }, ...row }: App) => ({ ...row, write, commands: raw });
    if (app) {
      if (req.method === 'DELETE') await grants.end(caller.id, app);
      else if (req.method !== 'PATCH') throw notAllowed('PATCH, DELETE');
      else if (!await grants.allow(caller.id, app, await rightsIn())) throw new Refused(404, 'not-found', 'This app is no longer signed in.');
      return sendJson(res, 200, { ok: true });
    }
    if (pathname !== '/account') throw notFound();
    switch (req.method) {
      case 'GET': return sendJson(res, 200, {
        write: caller.rights.write, commands: caller.rights.raw, apps: (await grants.list(caller.id, caller.space.key)).map(shown), ...await accountState(host, caller),
      });
      case 'PATCH':
        await begin(req, caller.id);
        await accounts.allow(caller.id, await rightsIn());
        return sendJson(res, 200, { ok: true });
      case 'DELETE': return sendJson(res, 200, { deleted: await deleteAccount(host, caller.id) });
      default: throw notAllowed('GET, PATCH, DELETE');
    }
  };

  const protocol: Handler = async (req, res) => {
    const caller = await callerOf(req);
    if (req.method !== 'POST') throw notAllowed('POST');
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new Refused(415, 'invalid-argument', 'Content-Type has to be application/json.');
    if (!visitors.hold(req, res, Math.min(Number(req.headers['content-length'] ?? jsonLimit), jsonLimit), heldLimit, heldByAll)) {
      throw new Refused(429, 'busy', 'Too many large calls from your network at the same time. Try again when one of them is answered.', { 'retry-after': '10' });
    }
    const text = await readBody(req, jsonLimit);
    await mcp.handle(req, res, caller, text, () => begin(req, caller.id));
  };

  const installed = distribution(engine.dir, engine.pin);
  const health: Handler = async (req, res) => {
    // only the machine itself asks without the proxy header.
    const inside = config.visitorHeader === undefined || req.headers[config.visitorHeader] === undefined;
    const { running, limit, waiting, busy } = engines.state;
    const facts = { version: installed?.manifest.version, engine: installed?.build, runtime: installed && runtimeKey(installed.manifest), uptime_s: Math.floor(process.uptime()), sessions: running, session_limit: limit, waiting, jobs_waiting: jobs.waiting,
      file_limit_mb: config.space.fileLimit / 2 ** 20, link_limit_mb: config.shared.one / 2 ** 20 };
    try {
      await fs.access(path.join(engine.dir, 'rizin.wasm'), constants.R_OK);
      await fs.access(config.store, constants.W_OK);
      const { bavail, bsize } = await fs.statfs(config.store);
      const free = bavail * bsize;
      sendJson(res, 200, {
        ok: true, ...facts, ...inside && { busy: busy || jobs.size > 0 || uploads.size > 0, memory_free_mb: Math.floor(os.freemem() / 2 ** 20), disk_free_mb: Math.floor(free / 2 ** 20) }, disk_full: free < config.space.reserve,
      }, { 'access-control-allow-origin': '*' });
    } catch (error) {
      sendJson(res, 503, { ok: false, why: (error as { code?: string }).code ?? 'failed', ...facts }, { 'access-control-allow-origin': '*' });
    }
  };

  const metadata: Handler = async (req, res, { pathname }) => {
    const document = signIn.metadata(pathname);
    if (!document) throw notFound();
    if (req.method !== 'GET') throw notAllowed('GET');
    sendJson(res, 200, document, { 'access-control-allow-origin': '*' });
  };

  const page = (show: (res: ServerResponse) => void): Handler => async (req, res) => {
    if (req.method !== 'GET') throw notAllowed('GET');
    show(res);
  };

  const routes: [RegExp, Handler][] = [
    [/^\/mcp$/, protocol], [/^\/files\/link\/./, link], [/^\/files(\/|$)/, files], [/^\/account(\/|$)/, account],
    [/^\/jobs(\/|$)/, job], [/^\/links(\/|$)/, project],
    [/^\/oauth\//, (req, res, url) => signIn.handle(req, res, url)], [/^\/\.well-known\//, metadata],
    [/^\/health$/, health], [/^\/privacy$/, page(res => pages.privacy(res))], [/^\/$/, page(res => pages.home(res))],
  ];

  const own = () => [address, ...(typeof listen === 'number' ? [`http://localhost:${port()}`, `http://127.0.0.1:${port()}`] : [])];
  const allowed = [...origins];
  function checkOrigin(req: IncomingMessage, res: ServerResponse) {
    const { origin } = req.headers;
    if (origin === undefined) return;
    if (!own().includes(origin) && !allowed.includes(origin)) throw new Refused(403, 'not-permitted', 'This server does not answer to other websites.');
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('vary', 'origin');
    res.setHeader('access-control-expose-headers', 'mcp-session-id, www-authenticate');
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    if (closing) throw new Refused(503, 'unavailable', 'The server is restarting. Try again in a minute.', { 'retry-after': '30', connection: 'close' });
    const url = URL.parse(req.url ?? '/', 'http://host');
    if (!url) throw notFound();
    const [, handler] = routes.find(([path]) => path.test(url.pathname)) ?? [];
    if (!handler) throw notFound();
    if (handler !== health && handler !== metadata) checkOrigin(req, res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE', 'access-control-max-age': '86400',
        'access-control-allow-headers': 'authorization, content-type, accept, mcp-protocol-version, mcp-method, mcp-name, mcp-session-id, last-event-id',
      }).end();
      return;
    }
    visitors.enter(res, config.connections);
    await handler(req, res, url);
  }

  const server = createServer({ keepAliveTimeout: 65_000, headersTimeout: 15_000, requestTimeout: 0 }, (req, res) => {
    if (req.method === 'HEAD') req.method = 'GET';
    handle(req, res).then(() => {
      // a large answer is buffered until the visitor takes it.
      if (!res.writableFinished) mustLeave(res, res.writableLength);
    }).catch(error => {
      if (error instanceof Refused && wantsPage(req)) pages.error(res, error);
      else if (!sendError(res, error) && !req.destroyed) log('failed', where(error));
    });
    // drain the rest of an unwanted body so the answer arrives and the connection stays, but not for long.
    res.once('finish', () => {
      req.resume();
      setTimeout(() => { if (!req.complete) req.destroy(); }, 5000).unref();
    });
  });
  server.maxConnections = config.connections * 4;
  const port = () => {
    const at = server.address();
    return typeof at === 'object' && at ? at.port : 0;
  };

  const sweep = async () => {
    visitors.forget();
    const deleted = await accounts.sweep(id => deleteAccount(host, id));
    const ended = await shared.sweep();
    if (deleted || ended) log('swept', { accounts: deleted, links: ended });
  };
  await sweep();
  const timer = setInterval(() => void sweep().catch(error => log('failed', where(error))), hour);

  if (typeof listen === 'string') rmSync(listen, { force: true });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    if (typeof listen === 'string') server.listen(listen, resolve);
    else server.listen(listen, '127.0.0.1', resolve);
  });
  // the proxy is in this server's group.
  if (typeof listen === 'string') chmodSync(listen, 0o660);
  address ||= `http://localhost:${port()}`;
  log('started', { listen: typeof listen === 'string' ? listen : port(), address, engine: installed?.build });

  return {
    address,
    async close(patience = 20_000) {
      if (closing) return;
      closing = true;
      clearInterval(timer);
      server.close();
      server.closeIdleConnections();
      await jobs.close();
      await engines.close(patience);
      await new Promise(resolve => setTimeout(resolve, 200));
      server.closeAllConnections();
      log('stopped');
    },
  };
}

const bearer = (req: IncomingMessage) => /^Bearer +(\S+) *$/i.exec(req.headers.authorization ?? '')?.[1];

function sizeOf(req: IncomingMessage) {
  const size = Number(req.headers['content-length'] ?? NaN);
  if (!Number.isSafeInteger(size)) throw new Refused(411, 'invalid-argument', 'The size of the file has to be known before it is sent. Send Content-Length.');
  return size;
}

const wantsPage = (req: IncomingMessage) => req.method === 'GET' && (req.headers.accept ?? '').includes('text/html');
const notFound = () => new Refused(404, 'not-found', 'There is nothing here.');
const notAllowed = (methods: string) => new Refused(405, 'invalid-argument', 'This address does not take this method.', { allow: methods });
