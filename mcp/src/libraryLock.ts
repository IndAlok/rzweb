import { ToolError } from './toolError.js';
import { move } from './move.js';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export interface ProcessOwner {
  pid: number;
  host: string;
  started?: string;
  // of the computer, in seconds. it only gets smaller when that is started again.
  uptime?: number;
}

interface Owner extends ProcessOwner {
  token: string;
}

const host = os.hostname();
const exists = (error: unknown) => error instanceof Error && 'code' in error &&
  ['EEXIST', 'ENOTEMPTY', 'EPERM', 'EACCES', 'EBUSY'].includes(String(error.code));
const missing = (error: unknown) => error instanceof Error && 'code' in error && error.code === 'ENOENT';

async function readOwner(directory: string): Promise<Owner | null> {
  try {
    const owner = JSON.parse(await fs.readFile(path.join(directory, 'owner.json'), 'utf8')) as Owner;
    if (typeof owner.token !== 'string' || !/^[0-9a-f-]{36}$/.test(owner.token) ||
        !Number.isSafeInteger(owner.pid) || owner.pid < 1 || typeof owner.host !== 'string') {
      throw new Error('Invalid project library lock.');
    }
    return owner;
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

let only: string | undefined;
// for a process that has the library to itself. every other owner is gone then, whoever has its pid now.
export function workAlone() {
  only = randomUUID();
}

// linux only. a crashed owner's pid can go to another process, its start time cannot.
async function startTime(pid: number) {
  const stat = await fs.readFile(`/proc/${pid}/stat`, 'utf8').catch(() => '');
  return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
}

export async function currentProcess(): Promise<ProcessOwner> {
  return { pid: process.pid, host, started: only ?? await startTime(process.pid), uptime: os.uptime() };
}

export async function stopped(owner: ProcessOwner) {
  if (only) return owner.started !== only;
  if (owner.host !== host) return false;
  if (owner.uptime !== undefined && owner.uptime > os.uptime()) return true;
  try {
    process.kill(owner.pid, 0);
  } catch (error) {
    // Permission errors are treated as a running owner.
    return error instanceof Error && 'code' in error && error.code === 'ESRCH';
  }
  const started = owner.started && await startTime(owner.pid);
  return Boolean(started) && started !== owner.started;
}

async function acquire(directory: string, owner: Owner) {
  const temporary = directory + '.' + owner.token + '.adding';
  try {
    await fs.mkdir(temporary, { mode: 0o700 });
    await fs.writeFile(path.join(temporary, 'owner.json'), JSON.stringify(owner), { flag: 'wx', mode: 0o600 });
    try {
      // A populated directory can be published atomically. Renaming over an
      // existing nonempty lock cannot replace it.
      await fs.rename(temporary, directory);
      return true;
    } catch (error) {
      if (exists(error)) return false;
      throw error;
    }
  } finally {
    await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function remove(directory: string, token: string) {
  const to = directory + '.' + token + '.released';
  // Remove ownership from the public name in one operation. A contender can
  // acquire that name while cleanup removes only the private directory.
  await move(directory, to);
  await fs.rm(to, { recursive: true, force: true, maxRetries: 5 });
}

async function reclaim(directory: string, owner: Owner, reaper: Owner, depth = 0): Promise<void> {
  if (depth > 4 || !await stopped(owner)) return;
  // Elect one reaper for this exact dead token. A contender that retries with
  // a stale read must confirm ownership a second time after its election.
  const election = directory + '.' + owner.token + '.reaper';
  if (!await acquire(election, reaper)) {
    const previous = await readOwner(election);
    if (previous) await reclaim(election, previous, reaper, depth + 1);
    return;
  }
  try {
    const current = await readOwner(directory);
    if (current?.token === owner.token && await stopped(current)) await remove(directory, owner.token);
  } finally {
    await remove(election, reaper.token);
  }
}

export async function withLibraryLock<T>(root: string, task: () => Promise<T>, wait = 30000): Promise<T> {
  await fs.mkdir(root, { recursive: true });
  const directory = path.resolve(root, '.write-lock');
  const owner = { ...await currentProcess(), token: randomUUID() };
  const deadline = Date.now() + wait;
  while (!await acquire(directory, owner)) {
    const existing = await readOwner(directory);
    if (existing) await reclaim(directory, existing, owner);
    if (Date.now() >= deadline) {
      const holder = existing ? `process ${existing.pid} on ${existing.host}` : 'another process';
      throw new ToolError('library-locked', `The project library is locked by ${holder}. If no RzWeb server runs there, delete ${directory} and retry.`);
    }
    await delay(20 + Math.random() * 20);
  }
  try {
    return await task();
  } finally {
    await remove(directory, owner.token).catch(error => console.warn('Could not release the local project lock', error));
  }
}
