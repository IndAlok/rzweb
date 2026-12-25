import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Rights } from '../server.js';
import { atomicWrite } from '../store.js';
import type { Accounts } from './accounts.js';

export const accessSeconds = 3600;
const accessLife = accessSeconds * 1000;
// a client that did not get the answer to its refresh asks again with the old token.
const repeat = 60_000;

// a token is the only way to the data key that lies beside its hash. the server knows neither the token nor the key.
interface Sealed {
  hash: string;
  until: number;
  key: string;
}
interface Grant {
  rights: Rights;
  created: number;
  used: number;
  client: string;
  // name and address of the app, sealed with the data key.
  app: string;
  access: Sealed[];
  refresh: Sealed;
  // the refresh token before this one, and until when it may still come back.
  before?: { hash: string; until: number };
}
export interface App {
  id: string;
  name: string;
  site: string;
  rights: Rights;
  created: number;
  used: number;
}
export interface Tokens {
  access: string;
  refresh: string;
  rights: Rights;
}
export interface TokenOwner {
  account: string;
  grant: string;
  key: Buffer;
  rights: Rights;
}

const grantId = /^[0-9a-f]{32}$/;
const mostApps = 50;
const hashOf = (secret: Uint8Array) => createHash('sha256').update(secret).digest('base64url');
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const wrapKey = (secret: Uint8Array) => Buffer.from(hkdfSync('sha256', secret, '', 'rzweb token', 32));

function lock(key: Uint8Array, data: Uint8Array) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  return Buffer.concat([nonce, cipher.update(data), cipher.final(), cipher.getAuthTag()]).toString('base64url');
}

function unlock(key: Uint8Array, text: string) {
  const data = Buffer.from(text, 'base64url');
  const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
  cipher.setAuthTag(data.subarray(-16));
  return Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]);
}

type Kind = 'rza_' | 'rzr_';

function makeToken(kind: Kind, account: string, grant: string, key: Uint8Array, life: number) {
  const secret = randomBytes(32);
  const text = kind + Buffer.concat([Buffer.from(account + grant, 'hex'), secret]).toString('base64url');
  return { text, sealed: { hash: hashOf(secret), until: Date.now() + life, key: lock(wrapKey(secret), key) } };
}

function readToken(kind: Kind, text: string) {
  if (!text.startsWith(kind) || !/^[\w-]{86}$/.test(text.slice(4))) return null;
  const data = Buffer.from(text.slice(4), 'base64url');
  return { account: data.toString('hex', 0, 16), grant: data.toString('hex', 16, 32), secret: data.subarray(32) };
}

// the apps that signed in to an account. they lie in its folder and go with it.
export class Grants {
  // answers of the last minute, for a client that asks twice.
  private readonly repeated = new Map<string, { tokens: Tokens; until: number }>();
  private readonly queue = new Map<string, Promise<unknown>>();

  constructor(private readonly accounts: Accounts) {}

  // a sign-in lasts as long as the account does without use.
  private get refreshLife() {
    return this.accounts.idleDays * 24 * 3_600_000;
  }

  private file(account: string, grant: string) {
    return path.join(this.accounts.home(account), 'apps', grant + '.json');
  }

  private async read(account: string, grant: string): Promise<Grant | null> {
    const text = await fs.readFile(this.file(account, grant), 'utf8').catch(() => null);
    return text === null ? null : JSON.parse(text) as Grant;
  }

  private async write(account: string, grant: string, value: Grant) {
    const file = this.file(account, grant);
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await atomicWrite(file, JSON.stringify(value));
  }

  // one change of a grant after the other.
  private change<T>(grant: string, task: () => Promise<T>): Promise<T> {
    const result = (this.queue.get(grant) ?? Promise.resolve()).then(task, task);
    const done = result.then(() => undefined, () => undefined);
    this.queue.set(grant, done);
    void done.then(() => { if (this.queue.get(grant) === done) this.queue.delete(grant); });
    return result;
  }

  async create({ account, key, rights, client, name, site }: { account: string; key: Uint8Array; rights: Rights; client: string; name: string; site: string }): Promise<Tokens & { grant: string }> {
    const others = await this.list(account, key);
    for (const { id } of others.slice(mostApps - 1)) await this.end(account, id);
    const grant = randomBytes(16).toString('hex');
    const access = makeToken('rza_', account, grant, key, accessLife);
    const refresh = makeToken('rzr_', account, grant, key, this.refreshLife);
    const now = Date.now();
    await this.write(account, grant, {
      rights, client, created: now, used: now, app: lock(key, Buffer.from(JSON.stringify({ name, site }))), access: [access.sealed], refresh: refresh.sealed,
    });
    return { access: access.text, refresh: refresh.text, rights, grant };
  }

  async check(text: string): Promise<TokenOwner | null> {
    const token = readToken('rza_', text);
    const grant = token && await this.read(token.account, token.grant);
    if (!grant) return null;
    const hash = hashOf(token.secret);
    const row = grant.access.find(row => same(row.hash, hash));
    if (!row || row.until <= Date.now()) return null;
    return { account: token.account, grant: token.grant, key: unlock(wrapKey(token.secret), row.key), rights: grant.rights };
  }

  // a refresh token works once. an old one that comes back later was copied, so the whole grant ends.
  async refresh(text: string, client: string): Promise<Tokens | null> {
    const token = readToken('rzr_', text);
    if (!token) return null;
    const { account, grant: id } = token;
    return this.change(id, async () => {
      const grant = await this.read(account, id);
      if (!grant || grant.client !== client) return null;
      const now = Date.now();
      const hash = hashOf(token.secret);
      if (!same(grant.refresh.hash, hash)) {
        const known = this.repeated.get(hash);
        if (known && known.until > now) return known.tokens;
        if (!grant.before || !same(grant.before.hash, hash) || grant.before.until <= now) await this.drop(account, id);
        return null;
      }
      if (grant.refresh.until <= now) {
        await this.drop(account, id);
        return null;
      }
      const key = unlock(wrapKey(token.secret), grant.refresh.key);
      const access = makeToken('rza_', account, id, key, accessLife);
      const refresh = makeToken('rzr_', account, id, key, this.refreshLife);
      await this.write(account, id, {
        ...grant, used: now, access: [access.sealed, ...grant.access.filter(row => row.until > now)].slice(0, 3), refresh: refresh.sealed,
        before: { hash, until: now + repeat },
      });
      const tokens = { access: access.text, refresh: refresh.text, rights: grant.rights };
      for (const [old, { until }] of this.repeated) if (until <= now) this.repeated.delete(old);
      this.repeated.set(hash, { tokens, until: now + repeat });
      return tokens;
    });
  }

  // either token of a grant takes it back.
  async revoke(text: string) {
    const token = readToken('rza_', text) ?? readToken('rzr_', text);
    const grant = token && await this.read(token.account, token.grant);
    if (!grant) return;
    const hash = hashOf(token.secret);
    if ([grant.refresh, ...grant.access].some(row => same(row.hash, hash))) await this.end(token.account, token.grant);
  }

  end(account: string, id: string) {
    return this.change(id, () => this.drop(account, id));
  }

  private async drop(account: string, id: string) {
    if (grantId.test(id)) await fs.rm(this.file(account, id), { force: true });
  }

  async allow(account: string, id: string, rights: Rights) {
    return this.change(id, async () => {
      const grant = grantId.test(id) && await this.read(account, id);
      if (!grant) return false;
      await this.write(account, id, { ...grant, rights });
      return true;
    });
  }

  // the key opens the names of the apps.
  async list(account: string, key: Uint8Array): Promise<App[]> {
    const names = await fs.readdir(path.join(this.accounts.home(account), 'apps')).catch(() => []);
    const apps: App[] = [];
    for (const file of names) {
      const id = file.slice(0, -'.json'.length);
      const grant = file.endsWith('.json') && await this.read(account, id);
      if (!grant) continue;
      if (grant.refresh.until <= Date.now()) await this.end(account, id);
      else apps.push({ id, ...JSON.parse(unlock(key, grant.app).toString()) as { name: string; site: string }, rights: grant.rights, created: grant.created, used: grant.used });
    }
    return apps.sort((a, b) => b.used - a.used);
  }
}
