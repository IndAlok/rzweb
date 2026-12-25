import { randomBytes } from 'node:crypto';
import type { Space } from './space.js';
import type { Caller } from './tools.js';

export interface Link {
  kind: 'upload' | 'download';
  token: string;
  account: string;
  space: Space;
  // the name of the file. an upload without one takes that of the file that is sent.
  name?: string;
  until: number;
  // whether the file may take the place of another one with its name.
  replaces: boolean;
  // a file is on its way.
  taken?: boolean;
  // the file that came through an upload link.
  received?: { name: string; size: number };
}

export const linkMinutes = 15;
const perAccount = 20;

// links of tools that lead to one file for a few minutes. a restart ends them.
export class Links {
  private readonly rows = new Map<string, Link>();
  private readonly waiting = new Map<string, Set<() => void>>();

  create(kind: Link['kind'], { id: account, space }: Pick<Caller, 'id' | 'space'>, name?: string, replaces = false): Link {
    this.clean();
    const own = [...this.rows.values()].filter(row => row.account === account);
    for (const { token } of own.slice(0, Math.max(0, own.length - perAccount + 1))) this.rows.delete(token);
    const link = { kind, token: randomBytes(24).toString('base64url'), account, space, name, replaces, until: Date.now() + linkMinutes * 60_000 };
    this.rows.set(link.token, link);
    return link;
  }

  // a link that still works.
  find(kind: Link['kind'], token: string): Link | undefined {
    this.clean();
    const link = this.rows.get(token);
    return link?.kind === kind && !link.received ? link : undefined;
  }

  // the same one after its file came.
  known(token: string, account: string): Link | undefined {
    this.clean();
    const link = this.rows.get(token);
    return link?.account === account ? link : undefined;
  }

  finish(link: Link, received: NonNullable<Link['received']>) {
    link.received = received;
    for (const wake of this.waiting.get(link.token) ?? []) wake();
  }

  // resolves when the file is there, the time is over or nobody waits any longer.
  async arrival(link: Link, seconds: number, signal: AbortSignal) {
    if (link.received || signal.aborted) return;
    const wakes = this.waiting.get(link.token) ?? new Set();
    this.waiting.set(link.token, wakes);
    await new Promise<void>(resolve => {
      const wake = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', wake);
        wakes.delete(wake);
        if (!wakes.size) this.waiting.delete(link.token);
        resolve();
      };
      const timer = setTimeout(wake, seconds * 1000);
      signal.addEventListener('abort', wake, { once: true });
      wakes.add(wake);
    });
  }

  forget(account: string) {
    for (const { token, account: owner } of this.rows.values()) if (owner === account) this.rows.delete(token);
  }

  private clean() {
    const now = Date.now();
    for (const { token, until } of this.rows.values()) if (until <= now) this.rows.delete(token);
  }
}
