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
  // seconds that an account waits for a place.
  line: number;
}

export interface CallOptions {
  signal: AbortSignal;
  progress(update: { progress: number; total?: number; message?: string }): void;
}

interface Call {
  resolve(result: CallToolResult): void;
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
  private isReady = false;
  private readonly child: ChildProcess;
  private readonly calls = new Map<number, Call>();
  private last = 0;
  private over?: 'time' | 'memory';

  constructor(start: WorkerStart, engine: { dir: string; pin?: string }, private readonly changed: () => void) {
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
      else this.receive(message);
    });
    this.gone = new Promise(resolve => {
      const end = () => {
        this.ending = true;
        lost(new ToolError('unavailable', 'The engine of the server did not start. Try again later.'));
        for (const id of this.calls.keys()) this.answer(id, this.lost());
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
      os.setPriority(pid, 5);
      writeFileSync(`/proc/${pid}/oom_score_adj`, '800');
    } catch {
      // other systems have neither.
    }
  }

  call(params: { name: string; arguments?: unknown }, rights: Rights, wait: number, { signal, progress }: CallOptions): Promise<CallToolResult> {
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
    if (this.over === 'time') return errorResult('over-limit', 'This call needed more time than the server gives to one call, and was stopped. ' + saved);
    if (this.over === 'memory') return errorResult('over-limit', 'This call needed more memory than the server gives to one account, and was stopped. ' + saved);
    return errorResult('failed', 'The engine ended while it worked on this call. ' + saved);
  }

  private answer(id: number, result: CallToolResult) {
    const call = this.calls.get(id);
    this.calls.delete(id);
    if (!this.calls.size) this.idleSince = Date.now();
    call?.resolve(result);
    this.changed();
  }

  // every answered call is saved, so a process can go at any time.
  end(over?: 'memory'): Promise<void> {
    if (this.ending) return this.gone;
    this.ending = true;
    this.over ??= over;
    if (this.child.connected) this.child.disconnect();
    const timer = setTimeout(() => this.child.kill('SIGKILL'), 3000);
    return this.gone.finally(() => clearTimeout(timer));
  }
}

interface Waiting {
  begin(): void;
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
  private readonly timer: NodeJS.Timeout;

  constructor(private readonly limits: EngineLimits, private readonly site: () => Pick<WorkerStart, 'address' | 'idleDays'>, private readonly engine: { dir: string; pin?: string }) {
    this.timer = setInterval(() => this.look(), 500);
    this.timer.unref();
  }

  get state() {
    return { running: this.running.size, limit: this.limits.engines, waiting: this.line.length };
  }

  async call(account: { id: string; space: Space; rights: Rights }, params: { name: string; arguments?: unknown }, options: CallOptions): Promise<CallToolResult> {
    const { calls, callWait } = this.limits;
    const pending = this.counts.get(account.id) ?? 0;
    if (pending >= calls) return errorResult('busy', `${calls} calls of this account wait for an answer already. Try again when one of them is done.`);
    this.counts.set(account.id, pending + 1);
    try {
      return await (await this.of(account, options)).call(params, account.rights, callWait, options);
    } catch (error) {
      return failure(error);
    } finally {
      const left = this.counts.get(account.id)! - 1;
      if (left) this.counts.set(account.id, left);
      else this.counts.delete(account.id);
    }
  }
  private readonly counts = new Map<string, number>();

  private async of(account: { id: string; space: Space }, options: CallOptions): Promise<Engine> {
    const known = this.running.get(account.id);
    if (known && !known.ending) return known;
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

  private async start({ id, space }: { id: string; space: Space }, options: CallOptions) {
    await this.running.get(id)?.gone;
    if (this.line.length || !this.free()) {
      await this.wait(options);
      this.given--;
    }
    if (this.closed) throw new ToolError('unavailable', 'The server is restarting. Try again in a minute.');
    const { callSeconds: seconds, engineMemory } = this.limits;
    const engine = new Engine({ ...this.site(), space, seconds, engineMemory, memory: engineMemory + 2 ** 28 }, this.engine, () => this.look());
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

  private wait({ signal, progress }: CallOptions) {
    return new Promise<void>((resolve, reject) => {
      const leave = (error?: Error) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        this.line = this.line.filter(row => row !== waiting);
        if (error) reject(error);
        else resolve();
      };
      const begin = () => {
        this.given++;
        leave();
      };
      const waiting: Waiting = { begin, told: -1, progress };
      const cancel = () => leave(new ToolError('cancelled', 'Stopped.'));
      const timer = setTimeout(() => leave(new ToolError('busy',
        `All ${this.limits.engines} places of this server are in use. Try again in a minute. Your files and projects are kept.`)), this.limits.line * 1000);
      signal.addEventListener('abort', cancel, { once: true });
      this.line.push(waiting);
      this.look();
    });
  }

  // ends what is idle for long, gives free places to those who wait, and makes one free when it can.
  private look() {
    const now = Date.now();
    const idle = [...this.running.values()].filter(engine => !engine.busy && !engine.ending).sort((a, b) => a.idleSince - b.idleSince);
    for (const engine of idle) if (now - engine.idleSince > this.limits.idle * 1000) void engine.end();
    let memory = 0;
    for (const engine of this.running.values()) memory += engine.memory;
    if (memory > this.limits.memory) {
      const largest = [...this.running.values()].filter(engine => !engine.ending).sort((a, b) => b.memory - a.memory)[0];
      void (idle.find(engine => !engine.ending) ?? largest)?.end('memory');
    }
    if (!this.line.length) return;
    if (this.free()) this.line[0].begin();
    else if (![...this.running.values()].some(engine => engine.ending)) {
      void idle.find(engine => now - engine.idleSince > this.limits.hold * 1000 || now - engine.started > 30 * this.limits.hold * 1000)?.end();
    }
    this.line.forEach((row, before) => {
      if (row.told === before) return;
      row.told = before;
      row.progress({ progress: 0, message: `All places of the server are in use. ${before} other accounts wait before this one.` });
    });
  }

  // for an account that is deleted.
  async end(id: string) {
    await this.running.get(id)?.end();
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
