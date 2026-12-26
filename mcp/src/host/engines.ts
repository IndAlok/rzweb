import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { fork, type ChildProcess } from 'node:child_process';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { errorResult, failure } from '../reply.js';
import type { Rights } from '../server.js';
import { ToolError } from '../toolError.js';
import { rightsKey, type WorkerNote, type WorkerStart } from './messages.js';
import type { Space } from './space.js';

export interface EngineLimits {
  // engines at the same time, and bytes for all of them.
  engines: number;
  memory: number;
  engineMemory: number;
  // seconds of processor time and of waiting for one call.
  callSeconds: number;
  callWait: number;
  // calls of one account that are not answered yet.
  calls: number;
  // seconds without a call before an engine ends, and before another account may take its place.
  idle: number;
  hold: number;
  // seconds that an account keeps its place while others wait. a call that runs then gets twice as long to finish.
  turn: number;
  // seconds that an account waits for a place.
  line: number;
}

export interface CallOptions {
  signal: AbortSignal;
  progress(update: { progress: number; total?: number; message?: string }): void;
}

interface Call {
  // nothing when the engine ended before it began with this call.
  resolve(result: CallToolResult | undefined): void;
  progress: CallOptions['progress'];
}

// what a new engine needs before it opens a file.
const smallest = 300 * 2 ** 20;
const here = path.dirname(fileURLToPath(import.meta.url));
const saved = 'The project is as it was last saved.';

// what an engine process can see: the code, the engine and the folder of its account. it writes only into that folder.
function permissions({ folder }: Space, engine: string) {
  const code = path.resolve(here, '../..');
  const flag = process.allowedNodeEnvironmentFlags.has('--permission') ? '--permission' : '--experimental-permission';
  const readable = [path.join(code, 'dist'), path.join(code, 'package.json'), path.join(code, 'node_modules'), engine, folder];
  return [flag, '--allow-worker', '--allow-fs-write=' + folder,
    ...new Set(readable.flatMap(place => [place, realpathSync(place)]).map(place => '--allow-fs-read=' + place))];
}

class Engine {
  readonly ready: Promise<void>;
  readonly gone: Promise<void>;
  readonly started = Date.now();
  idleSince = Date.now();
  ending = false;
  // when it was told to make room. it takes no new calls from then on.
  leaving = 0;
  private isReady = false;
  private readonly child: ChildProcess;
  private readonly calls = new Map<number, Call>();
  private last = 0;
  private current?: number;
  private over?: 'time' | 'memory' | 'turn';

  constructor(start: WorkerStart, engine: { dir: string; pin?: string }, readonly visitor: string, readonly steady: boolean, private readonly changed: () => void) {
    this.child = fork(path.join(here, 'worker.js'), [], {
      execArgv: ['--expose-gc', '--no-warnings', ...permissions(start.space, engine.dir)],
      env: { RZWEB_WASM_DIR: engine.dir, ...engine.pin && { RZWEB_MANIFEST_SHA256: engine.pin } },
      // the engine prints names out of files. they belong into no log.
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      serialization: 'advanced',
    });
    const { pid } = this.child;
    if (pid) this.yield(pid);
    let ready: () => void;
    let lost: (error: Error) => void;
    this.ready = new Promise((resolve, reject) => { ready = resolve; lost = reject; });
    this.ready.catch(() => undefined);
    this.child.on('message', (message: WorkerNote | { id?: number; method?: string }) => {
      if ('ready' in message) {
        this.isReady = true;
        this.idleSince = Date.now();
        ready();
      } else if ('over' in message) this.over = message.over;
      else if ('running' in message) this.current = message.running;
      else this.receive(message);
    });
    this.gone = new Promise(resolve => {
      const end = () => {
        this.ending = true;
        lost(new ToolError('unavailable', 'The engine of the server did not start. Try again later.'));
        for (const id of this.calls.keys()) this.answer(id, this.current === undefined || this.current === id ? this.lost() : undefined);
        resolve();
      };
      this.child.once('exit', end);
      this.child.on('error', end);
    });
    this.child.send(start);
  }

  get busy() {
    return this.calls.size > 0 || !this.isReady;
  }

  // bytes that only this process uses.
  get memory(): number {
    try {
      const [, kib] = /^RssAnon:\s+(\d+)/m.exec(readFileSync(`/proc/${this.child.pid}/status`, 'utf8')) ?? [];
      return Math.max(Number(kib) * 1024, smallest);
    } catch {
      return smallest;
    }
  }

  // the front process and everything else on the machine go first, and this process is the first to go when memory ends.
  private yield(pid: number) {
    try {
      os.setPriority(pid, this.steady ? 10 : 5);
      writeFileSync(`/proc/${pid}/oom_score_adj`, '800');
    } catch {
      // other systems have neither.
    }
  }

  call(params: { name: string; arguments?: unknown }, rights: Rights, wait: number, { signal, progress }: CallOptions): Promise<CallToolResult | undefined> {
    const id = ++this.last;
    return new Promise(resolve => {
      let end: NodeJS.Timeout | undefined;
      const stop = () => this.child.connected && this.child.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id } });
      const timer = setTimeout(() => {
        this.over = 'time';
        stop();
        end = setTimeout(() => this.child.kill('SIGKILL'), 10_000);
      }, wait * 1000);
      const cancel = () => {
        stop();
        this.answer(id, errorResult('cancelled', 'Stopped. ' + saved));
      };
      this.calls.set(id, {
        progress,
        resolve: result => {
          clearTimeout(timer);
          clearTimeout(end);
          signal.removeEventListener('abort', cancel);
          resolve(result);
        },
      });
      signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted) return cancel();
      this.child.send({ jsonrpc: '2.0', id, method: 'tools/call', params: { ...params, _meta: { progressToken: id, [rightsKey]: { write: rights.write, raw: rights.raw } } } });
    });
  }

  private receive(message: { id?: number; method?: string; params?: { progressToken?: number; progress: number }; result?: CallToolResult; error?: { code: number; message: string } }) {
    const { id, method, params, result, error } = message;
    if (method === 'notifications/progress') this.calls.get(params?.progressToken ?? 0)?.progress(params!);
    else if (id !== undefined && !method) {
      this.answer(id, result?.isError && this.over ? this.lost() : result ?? { content: [{ type: 'text', text: error!.message }], isError: true });
      this.over = undefined;
    }
  }

  private lost() {
    if (this.over === 'time') return errorResult('over-limit', 'This call needed more time than the server gives to one call, and was stopped. ' + saved, 'time');
    if (this.over === 'memory') return errorResult('over-limit', 'This call needed more memory than the server gives to one account, and was stopped. ' + saved, 'memory');
    if (this.over === 'turn') return errorResult('over-limit', 'Others wait for a place on this server, so this long call was stopped. Try again later. ' + saved);
    return errorResult('failed', 'The engine ended while it worked on this call. ' + saved);
  }

  private answer(id: number, result: CallToolResult | undefined) {
    const call = this.calls.get(id);
    this.calls.delete(id);
    if (!this.calls.size) this.idleSince = Date.now();
    call?.resolve(result);
    this.changed();
  }

  // every answered call is saved, so a process can go at any time.
  end(over?: 'memory' | 'turn'): Promise<void> {
    if (this.ending) return this.gone;
    this.ending = true;
    this.over ??= over;
    if (this.child.connected) this.child.disconnect();
    const timer = setTimeout(() => this.child.kill('SIGKILL'), 3000);
    return this.gone.finally(() => clearTimeout(timer));
  }
}

// an account and the network that it calls from.
interface Account {
  id: string;
  space: Space;
  rights: Rights;
  visitor: string;
  // has a limit of its own, so it keeps its place until it is done. other engines go first.
  steady?: boolean;
}

interface Waiting extends Pick<Account, 'id' | 'visitor'> {
  // place tells whether a new engine can start. otherwise the one of the account goes on.
  begin(place: boolean): void;
  told: number;
  progress: CallOptions['progress'];
}

// one engine process for each account that works. an account without one waits until a place is free.
export class Engines {
  private readonly running = new Map<string, Engine>();
  private readonly starting = new Map<string, Promise<Engine>>();
  private line: Waiting[] = [];
  // places given to accounts whose engine is about to start.
  private given = 0;
  private closed = false;
  // accounts that are being deleted.
  private readonly shut = new Set<string>();
  private readonly timer: NodeJS.Timeout;

  constructor(private readonly limits: EngineLimits, private readonly site: () => Pick<WorkerStart, 'address' | 'idleDays'>, private readonly engine: { dir: string; pin?: string }) {
    this.timer = setInterval(() => this.look(), 500);
    this.timer.unref();
  }

  get state() {
    return { running: this.running.size, limit: this.limits.engines, waiting: this.line.length };
  }

  async call(account: Account, params: { name: string; arguments?: unknown }, options: CallOptions): Promise<CallToolResult> {
    const { calls, callWait } = this.limits;
    const pending = this.counts.get(account.id) ?? 0;
    if (pending >= calls) return errorResult('busy', `${calls} calls of this account wait for an answer already. Try again when one of them is done.`);
    this.counts.set(account.id, pending + 1);
    try {
      let result: CallToolResult | undefined;
      // a call that only waited goes on with the next engine.
      while (!result) result = await (await this.of(account, options)).call(params, account.rights, callWait, options);
      return result;
    } catch (error) {
      return failure(error);
    } finally {
      const left = this.counts.get(account.id)! - 1;
      if (left) this.counts.set(account.id, left);
      else this.counts.delete(account.id);
    }
  }
  private readonly counts = new Map<string, number>();

  private at(id: string) {
    const engine = this.running.get(id);
    return engine && !engine.ending && !engine.leaving ? engine : undefined;
  }

  private async of(account: Account, options: CallOptions): Promise<Engine> {
    const known = this.at(account.id);
    if (known) return known;
    let starting = this.starting.get(account.id);
    if (!starting) {
      starting = this.start(account, options).finally(() => this.starting.delete(account.id));
      this.starting.set(account.id, starting);
    }
    return starting.catch(error => {
      // the call that asked for the engine was cancelled, this one was not.
      if (error instanceof ToolError && error.code === 'cancelled' && !options.signal.aborted) return this.of(account, options);
      throw error;
    });
  }

  private async start(account: Account, options: CallOptions): Promise<Engine> {
    const { id, space, visitor, steady = false } = account;
    if (this.running.has(id) || this.line.length || !this.free()) {
      if (!await this.wait(account, options)) return this.at(id) ?? this.start(account, options);
      this.given--;
    }
    if (this.closed) throw new ToolError('unavailable', 'The server is restarting. Try again in a minute.');
    if (this.shut.has(id)) throw new ToolError('unavailable', 'This account is being deleted.');
    const { callSeconds: seconds, engineMemory } = this.limits;
    const engine = new Engine({ ...this.site(), space, seconds, engineMemory, memory: engineMemory + 2 ** 28 }, this.engine, visitor, steady, () => this.look());
    this.running.set(id, engine);
    void engine.gone.then(() => {
      if (this.running.get(id) === engine) this.running.delete(id);
      this.look();
    });
    await engine.ready;
    return engine;
  }

  private free() {
    let memory = smallest;
    for (const engine of this.running.values()) memory += engine.memory;
    return this.running.size + this.given < this.limits.engines && memory <= this.limits.memory;
  }

  // true with a new place, false when the engine of the account goes on after all.
  private wait({ id, visitor }: Account, { signal, progress }: CallOptions) {
    return new Promise<boolean>((resolve, reject) => {
      const leave = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        this.line = this.line.filter(row => row !== waiting);
      };
      const refuse = (error: Error) => {
        leave();
        reject(error);
      };
      const begin = (place: boolean) => {
        if (place) this.given++;
        leave();
        resolve(place);
      };
      const waiting: Waiting = { id, visitor, begin, told: -1, progress };
      const cancel = () => refuse(new ToolError('cancelled', 'Stopped.'));
      const timer = setTimeout(() => refuse(new ToolError('busy',
        `All ${this.limits.engines} places of this server are in use. Try again in a minute. Your files and projects are kept.`)), this.limits.line * 1000);
      signal.addEventListener('abort', cancel, { once: true });
      this.line.push(waiting);
      this.look();
    });
  }

  // gives free places to those who wait, makes room for the others, and ends what is idle for long.
  private look() {
    const now = Date.now();
    const { idle, hold, turn } = this.limits;
    const all = [...this.running.values()];
    const crowd = (visitor: string) => all.filter(engine => engine.visitor === visitor).length;
    // an account whose last engine still ends cannot start the next one.
    const waiting = this.line.filter(({ id }) => !this.running.has(id)).sort((a, b) => crowd(a.visitor) - crowd(b.visitor));
    while (waiting.length && this.free()) waiting.shift()!.begin(true);
    if (!waiting.length) for (const engine of all) engine.leaving = 0;
    for (const { id, begin } of this.line) if (this.at(id)) begin(false);

    const resting = all.filter(engine => !engine.busy).sort((a, b) => a.idleSince - b.idleSince);
    const long = all.filter(({ started, steady }) => !steady && now - started > turn * 1000).sort((a, b) => crowd(b.visitor) - crowd(a.visitor) || a.started - b.started);
    let missing = waiting.length - all.filter(engine => engine.ending || engine.leaving).length;
    for (const engine of [...resting.filter(({ idleSince }) => now - idleSince > hold * 1000), ...long]) {
      if (missing <= 0) break;
      if (engine.ending || engine.leaving) continue;
      engine.leaving = now;
      missing--;
    }
    for (const engine of all) {
      if (!engine.busy && (engine.leaving || now - engine.idleSince > idle * 1000)) void engine.end();
      else if (engine.leaving && now - engine.leaving > 2 * turn * 1000) void engine.end('turn');
    }
    if (all.reduce((sum, { memory }) => sum + memory, 0) > this.limits.memory && !all.some(({ ending }) => ending)) {
      void (resting[0] ?? all.sort((a, b) => b.memory - a.memory)[0]).end('memory');
    }

    const others = this.line.length - 1;
    for (const row of this.line) {
      if (row.told === others || this.free()) continue;
      row.told = others;
      row.progress({ progress: 0, message: `All places of the server are in use. ${others} other accounts wait too.` });
    }
  }

  async end(id: string) {
    await this.running.get(id)?.end();
  }

  // does something with the folder of an account while no engine works in it.
  async without<T>(id: string, task: () => Promise<T>) {
    this.shut.add(id);
    try {
      await this.end(id);
      return await task();
    } finally {
      this.shut.delete(id);
    }
  }

  // calls that run get some time to finish.
  async close(patience: number) {
    this.closed = true;
    clearInterval(this.timer);
    const end = Date.now() + patience;
    while (Date.now() < end && [...this.running.values()].some(engine => engine.busy)) await new Promise(resolve => setTimeout(resolve, 50));
    await Promise.all([...this.running.values()].map(engine => engine.end()));
  }
}
