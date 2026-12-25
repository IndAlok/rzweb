import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { cleanName } from '../names.js';
import type { Rights } from '../server.js';
import { readKey } from './accountKey.js';
import type { Accounts } from './accounts.js';
import { accessSeconds, type Grants, type Tokens } from './grants.js';
import type { Pages } from './pages.js';
import { accountOf } from './space.js';
import { readFields, Refused, sendJson } from './web.js';

export const scopes = ['read', 'write', 'commands'];
const scopeOf = ({ write, raw }: Rights) => ['read', ...write ? ['write'] : [], ...raw ? ['commands'] : []].join(' ');

// what an app says about itself.
export interface Client {
  id: string;
  name: string;
  redirects: string[];
}

export interface Request {
  client: Client;
  redirect: string;
  state?: string;
  challenge: string;
  scope: string;
}

interface Code {
  request: Request;
  account: string;
  key: Uint8Array;
  rights: Rights;
  until: number;
  // the sign-in that came of it. a code that comes twice was copied.
  grant?: { account: string; id: string };
}

const codeSeconds = 120;
// of one account.
const mostCodes = 10;
const loopback = (url: URL) => url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);

class SignInError extends Error {
  constructor(readonly error: string, message: string, readonly status = 400) {
    super(message);
  }
}

// an address where a code may go: a website, or this computer.
function redirectAddress(text: unknown): URL | null {
  if (typeof text !== 'string' || text.length > 1000 || !URL.canParse(text)) return null;
  const url = new URL(text);
  return (url.protocol === 'https:' || loopback(url)) && !text.includes('#') && !url.username && !url.password ? url : null;
}

// the same address letter by letter. only the port of this computer is chosen anew each time.
function sameRedirect(registered: string, given: string) {
  if (registered === given) return true;
  const [a, b] = [redirectAddress(registered), redirectAddress(given)];
  if (!a || !b || !loopback(a) || !loopback(b)) return false;
  a.port = b.port = '';
  return a.href === b.href;
}

function clientFrom(id: string, { client_name: name, redirect_uris: redirects }: Record<string, unknown>): Client {
  if (!Array.isArray(redirects) || !redirects.length || redirects.length > 20 || !redirects.every(redirectAddress)) {
    throw new SignInError('invalid_redirect_uri', 'redirect_uris has to name https addresses or addresses of this computer.');
  }
  return { id, name: Array.from(cleanName(typeof name === 'string' ? name : '')).slice(0, 80).join(''), redirects: redirects as string[] };
}

// the address of a description that an app publishes, as its name.
export function documentAddress(id: string): URL | null {
  if (!id.startsWith('https://') || id.length > 1000 || !URL.canParse(id)) return null;
  const url = new URL(id);
  return url.href === id && url.pathname !== '/' && !id.includes('#') && !url.username && !url.password ? url : null;
}

export class SignIn {
  private readonly codes = new Map<string, Code>();

  constructor(
    private readonly address: () => string, private readonly accounts: Accounts, private readonly grants: Grants, private readonly pages: Pages,
    private readonly documents: boolean, private readonly begin: (req: IncomingMessage, id: string) => Promise<void>,
  ) {}

  private get resource() {
    return this.address() + '/mcp';
  }

  metadata(pathname: string): object | null {
    const issuer = this.address();
    if (['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'].includes(pathname)) {
      return {
        resource: this.resource, authorization_servers: [issuer], scopes_supported: scopes, bearer_methods_supported: ['header'],
        resource_name: 'RzWeb', resource_documentation: issuer + '/', resource_policy_uri: issuer + '/privacy',
      };
    }
    if (pathname === '/.well-known/oauth-authorization-server') {
      return {
        issuer, authorization_endpoint: issuer + '/oauth/authorize', token_endpoint: issuer + '/oauth/token', registration_endpoint: issuer + '/oauth/register',
        revocation_endpoint: issuer + '/oauth/revoke', scopes_supported: scopes, response_types_supported: ['code'], response_modes_supported: ['query'],
        grant_types_supported: ['authorization_code', 'refresh_token'], token_endpoint_auth_methods_supported: ['none'], revocation_endpoint_auth_methods_supported: ['none'],
        code_challenge_methods_supported: ['S256'], authorization_response_iss_parameter_supported: true, client_id_metadata_document_supported: this.documents,
        op_policy_uri: issuer + '/privacy',
      };
    }
    return null;
  }

  async handle(req: IncomingMessage, res: ServerResponse, url: URL) {
    const step = url.pathname.slice('/oauth/'.length);
    const method = step === 'authorize' && req.method === 'GET' ? 'GET' : 'POST';
    if (!['authorize', 'token', 'register', 'revoke'].includes(step)) throw new Refused(404, 'not-found', 'There is nothing here.');
    if (req.method !== method) throw new Refused(405, 'invalid-argument', 'This address does not take this method.', { allow: step === 'authorize' ? 'GET, POST' : 'POST' });
    try {
      if (step === 'authorize') await (method === 'GET' ? this.page(res, url) : this.allow(req, res, url));
      else if (step === 'token') sendJson(res, 200, await this.token(await readFields(req)), { pragma: 'no-cache' });
      else if (step === 'register') sendJson(res, 201, this.register(await readFields(req)));
      else {
        const { token } = await readFields(req);
        if (typeof token === 'string') await this.grants.revoke(token);
        sendJson(res, 200, {});
      }
    } catch (error) {
      if (!(error instanceof SignInError)) throw error;
      sendJson(res, error.status, { error: error.error, error_description: error.message });
    }
  }

  // a registration is not stored. the name that the app gets holds all of it, marked by this server.
  private register(fields: Record<string, unknown>) {
    const { name, redirects } = clientFrom('', fields);
    const facts = Buffer.from(JSON.stringify([name, redirects])).toString('base64url');
    if (facts.length > 3000) throw new SignInError('invalid_client_metadata', 'This registration is too long.');
    return {
      client_id: facts + '.' + this.accounts.mark('client', facts), client_id_issued_at: Math.floor(Date.now() / 1000), client_name: name || undefined,
      redirect_uris: redirects, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
    };
  }

  private registered(id: string): Client | null {
    const [facts, mark] = id.split('.');
    if (!facts || mark !== this.accounts.mark('client', facts)) return null;
    const [name, redirects] = JSON.parse(Buffer.from(facts, 'base64url').toString()) as [string, string[]];
    return { id, name, redirects };
  }

  // the server opens no address that somebody names. the browser of the visitor reads the description of the app and sends it along.
  private described(id: string, document: unknown): Client {
    if (typeof document !== 'object' || !document) throw new SignInError('invalid_client', 'The description of this app could not be read.');
    const fields = document as Record<string, unknown>;
    if (fields.client_id !== id) throw new SignInError('invalid_client', 'The description of this app names another address.');
    return clientFrom(id, fields);
  }

  // what went wrong is shown here until the address to go back to is known to be right.
  private request(query: URLSearchParams, document?: unknown): Request {
    for (const name of new Set(query.keys())) if (query.getAll(name).length > 1) throw new SignInError('invalid_request', name + ' is there twice.');
    const id = query.get('client_id') ?? '';
    const client = documentAddress(id) ? this.described(id, document) : this.registered(id);
    if (!client) throw new SignInError('invalid_client', 'This server does not know the app that sent you here. Remove the connection in the app and add it again.');
    const redirect = query.get('redirect_uri') ?? (client.redirects.length === 1 ? client.redirects[0] : '');
    if (!client.redirects.some(row => sameRedirect(row, redirect))) throw new SignInError('invalid_request', 'The app wants to go back to an address that it did not register.');
    return { client, redirect, state: query.get('state') ?? undefined, challenge: query.get('code_challenge') ?? '', scope: query.get('scope') ?? '' };
  }

  // problems that the app has to hear about.
  private problem(query: URLSearchParams, { challenge }: Request): [string, string] | undefined {
    if (query.get('response_type') !== 'code') return ['unsupported_response_type', 'Only response_type=code is supported.'];
    if (query.get('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(challenge)) return ['invalid_request', 'A code_challenge with S256 is needed.'];
    if (!this.isOwn(query.get('resource'))) return ['invalid_target', 'This server only gives access to ' + this.resource + '.'];
    return undefined;
  }

  private isOwn(resource: unknown) {
    return resource === null || resource === undefined || [this.resource, this.resource + '/', this.address(), this.address() + '/'].includes(resource as string);
  }

  private back({ redirect, state }: Request, fields: Record<string, string>) {
    const url = new URL(redirect);
    for (const [name, value] of Object.entries({ ...fields, ...state !== undefined && { state }, iss: this.address() })) url.searchParams.set(name, value);
    return url.href;
  }

  private async page(res: ServerResponse, { searchParams: query }: URL) {
    const id = query.get('client_id') ?? '';
    const document = documentAddress(id);
    if (document) return this.pages.signIn(res, { site: document.host, document: id });
    let request: Request;
    try {
      request = this.request(query);
    } catch (error) {
      if (!(error instanceof SignInError)) throw error;
      return this.pages.noSignIn(res, error.message);
    }
    const problem = this.problem(query, request);
    if (problem) return void res.writeHead(302, { location: this.back(request, { error: problem[0], error_description: problem[1] }), 'cache-control': 'no-store' }).end();
    const { client: { name }, redirect, scope } = request;
    this.pages.signIn(res, { name, ...landing(redirect), wants: scope.split(' ') });
  }

  // the page sends the key. the answer says where to go next.
  private async allow(req: IncomingMessage, res: ServerResponse, { searchParams: query }: URL) {
    const { key: text, write, commands, refuse, describe, document } = await readFields(req);
    const request = this.request(query, document);
    const problem = this.problem(query, request);
    if (problem) return sendJson(res, 200, { location: this.back(request, { error: problem[0], error_description: problem[1] }) });
    if (describe === true) return sendJson(res, 200, { name: request.client.name, ...landing(request.redirect) });
    if (refuse === true) return sendJson(res, 200, { location: this.back(request, { error: 'access_denied', error_description: 'The user said no.' }) });
    const secret = typeof text === 'string' ? readKey(text.trim()) : null;
    if (!secret) throw new Refused(400, 'invalid-argument', 'This is not a key. Check it for a typing mistake.');
    const { id, key } = accountOf(secret);
    await this.begin(req, id);
    const now = Date.now();
    for (const [code, { until }] of this.codes) if (until + 600_000 < now) this.codes.delete(code);
    const own = [...this.codes].filter(([, { account }]) => account === id);
    for (const [code] of own.slice(0, Math.max(0, own.length - mostCodes + 1))) this.codes.delete(code);
    const code = randomBytes(32).toString('base64url');
    this.codes.set(code, { request, account: id, key, rights: { write: write === true, raw: commands === true }, until: now + codeSeconds * 1000 });
    sendJson(res, 200, { location: this.back(request, { code }) }, { 'set-cookie': this.cookie(id) });
  }

  private async token({ grant_type: type, client_id: client, resource, ...fields }: Record<string, unknown>) {
    if (typeof client !== 'string') throw new SignInError('invalid_client', 'client_id is missing.', 401);
    if (!this.isOwn(resource)) throw new SignInError('invalid_target', 'This server only gives access to ' + this.resource + '.');
    if (type === 'refresh_token') {
      const tokens = typeof fields.refresh_token === 'string' && await this.grants.refresh(fields.refresh_token, client);
      if (!tokens) throw new SignInError('invalid_grant', 'This sign-in has ended or was taken back.');
      return answer(tokens);
    }
    if (type !== 'authorization_code') throw new SignInError('unsupported_grant_type', 'Only authorization_code and refresh_token are supported.');
    const code = this.codes.get(String(fields.code));
    if (code?.grant) await this.grants.end(code.grant.account, code.grant.id);
    const { code_verifier: verifier, redirect_uri: redirect } = fields;
    const wrong = !code || code.grant || code.until < Date.now() || code.request.client.id !== client || (redirect !== undefined && redirect !== code.request.redirect)
      || typeof verifier !== 'string' || !/^[\w.~-]{43,128}$/.test(verifier) || createHash('sha256').update(verifier).digest('base64url') !== code.request.challenge;
    if (wrong) throw new SignInError('invalid_grant', 'This code was used before, is too old or belongs to another app.');
    const { request, account, key, rights } = code;
    // used before the first wait, so that two requests cannot both have it.
    code.grant = { account, id: '' };
    code.key = new Uint8Array();
    const { grant, ...tokens } = await this.grants.create({ account, key, rights, client, name: request.client.name, site: landing(request.redirect).site });
    code.grant.id = grant;
    return answer(tokens);
  }

  // tells the pages of this server which account a browser belongs to. it opens nothing.
  cookie(account: string) {
    const secure = this.address().startsWith('https:') ? ' Secure;' : '';
    return `rzweb=${account}.${this.accounts.mark('browser', account)}; Path=/; HttpOnly;${secure} SameSite=Lax; Max-Age=${this.accounts.idleDays * 24 * 3600}`;
  }

  browserOf(req: IncomingMessage): string | null {
    const [, account, mark] = /(?:^|;\s*)rzweb=([0-9a-f]{32})\.([\w-]+)/.exec(req.headers.cookie ?? '') ?? [];
    return account && mark === this.accounts.mark('browser', account) ? account : null;
  }
}

const answer = ({ access, refresh, rights }: Tokens) => (
  { access_token: access, token_type: 'Bearer', expires_in: accessSeconds, refresh_token: refresh, scope: scopeOf(rights) });

// where the visitor goes after signing in.
function landing(redirect: string) {
  const url = new URL(redirect);
  return { site: url.host, local: loopback(url) };
}
