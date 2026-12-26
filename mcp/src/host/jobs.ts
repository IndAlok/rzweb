import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { passIds, type AnalysisPlan } from '../passes.js';
import { codeOf, reasonOf, ToolError } from '../toolError.js';
import type { Engines } from './engines.js';
import { AccountFiles, type Space } from './space.js';
import { customerOf } from './web.js';

export interface JobLimits {
  // analyses at the same time, in the line behind them, and of one visitor.
  running: number;
  waiting: number;
  each: number;
  // seconds without a question of its page before a job is deleted.
  kept: number;
}

const address = z.string().regex(/^0x[0-9a-f]{1,16}$/i);
const shape = z.strictObject({
  depth: z.number().int().min(1).max(3).optional(), again: z.boolean().optional(), passes: z.array(z.enum(passIds)).min(1).max(passIds.length).optional(),
  range: z.strictObject({ from: address, to: address }).optional(),
}).refine(({ depth, passes }) => !depth !== !passes);

export function readPlan(text: string): AnalysisPlan {
  try {
    return shape.parse(JSON.parse(text)) as AnalysisPlan;
  } catch {
    throw new ToolError('invalid-argument', 'The plan of the analysis is not right.');
  }
}

export type JobState =
  | { state: 'waiting'; place?: number }
  | { state: 'running'; message: string; progress: number }
  // complete is false when only the first stages fit into the limits.
  | { state: 'done'; complete: boolean; depth: number; functions: number; references: number; coverage?: number; size: number }
  | { state: 'failed'; code: string; message: string };

interface Job {
  id: string;
  visitor: string;
  plan: AnalysisPlan;
  space: Space;
  state: JobState;
  seen: number;
  readonly stop: AbortController;
  work?: Promise<void>;
}

interface Finished {
  depth: number;
  functions: number;
  references: number;
  coverage?: number;
  phases: string[];
  cancelled: boolean;
}

const program = 'program.rzwebprj';
const result = 'result.rzdb';

const stopped = (limit: unknown) => `The analysis needed more ${limit === 'memory' ? 'memory' : 'time'} than this server gives to one program, and was stopped.`;

// programs that a page sends to be analyzed. nothing of them outlives the page: their keys are in memory only.
export class Jobs {
  private readonly rows = new Map<string, Job>();
  private readonly folder: string;
  private running = 0;
  private closed = false;
  private readonly timer: NodeJS.Timeout;

  constructor(store: string, private readonly room: Omit<Space, 'folder' | 'key'>, private readonly limits: JobLimits, private readonly engines: Engines) {
    this.folder = path.join(store, 'jobs');
    // whatever a crash left cannot be read by anybody.
    rmSync(this.folder, { recursive: true, force: true });
    mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    this.timer = setInterval(() => this.sweep(), 5000);
    this.timer.unref();
  }

  // those that wait for their turn.
  private get line() {
    return [...this.rows.values()].filter(({ state }) => state.state === 'waiting');
  }

  get waiting() {
    return this.line.length;
  }

  async add(visitor: string, plan: AnalysisPlan, size: number, content: AsyncIterable<Uint8Array>) {
    const { waiting, each } = this.limits;
    const here = (whose: (visitor: string) => string) => [...this.rows.values()].filter(job => whose(job.visitor) === whose(visitor)).length;
    if (here(network => network) >= each || (visitor.includes(':') && here(customerOf) >= each * 4)) {
      throw new ToolError('busy', `${each} programs from your network are here already. Wait for one of them, or stop it.`);
    }
    if (this.waiting >= waiting) throw new ToolError('busy', `${waiting} programs wait for the server already. Try again later, or analyze in the browser.`);
    const id = randomBytes(24).toString('base64url');
    const space = { ...this.room, limit: this.room.fileLimit * 4, folder: path.join(this.folder, randomBytes(16).toString('hex')), key: randomBytes(32) };
    const job: Job = { id, visitor, plan, space, state: { state: 'waiting' }, seen: Date.now(), stop: new AbortController() };
    // it has its place in the line from the first byte on.
    this.rows.set(id, job);
    try {
      await fs.mkdir(space.folder, { mode: 0o700 });
      await new AccountFiles(space).put(program, size, this.arrives(job, content));
    } catch (error) {
      await this.end(id);
      throw error;
    }
    job.work = Promise.resolve();
    this.begin();
    return { id, ...this.about(id) };
  }

  private async* arrives(job: Job, content: AsyncIterable<Uint8Array>) {
    for await (const chunk of content) {
      job.seen = Date.now();
      yield chunk;
    }
  }

  private find(id: string) {
    const job = this.rows.get(id);
    if (!job) throw new ToolError('not-found', 'The server no longer has this program. It was stopped, taken over or given up after a while.');
    job.seen = Date.now();
    return job;
  }

  about(id: string): JobState {
    const job = this.find(id);
    return job.state.state === 'waiting' ? { ...job.state, place: this.line.indexOf(job) + 1 } : job.state;
  }

  // the caller closes it.
  result(id: string) {
    const { state, space } = this.find(id);
    if (state.state !== 'done') throw new ToolError('not-found', 'This analysis has no result yet.');
    return new AccountFiles(space).read(result);
  }

  // stops the work and deletes everything of it.
  async end(id: string) {
    const job = this.rows.get(id);
    if (!job) return false;
    this.rows.delete(id);
    job.stop.abort();
    await job.work;
    await fs.rm(job.space.folder, { recursive: true, force: true });
    this.begin();
    return true;
  }

  private sweep() {
    const before = Date.now() - this.limits.kept * 1000;
    for (const { id, seen } of this.rows.values()) if (seen < before) void this.end(id);
  }

  private begin() {
    if (this.closed) return;
    // a program that still arrives lets the ones behind it go first.
    for (const job of this.line.filter(({ work }) => work)) {
      if (this.running >= this.limits.running) return;
      this.running++;
      job.state = { state: 'running', message: 'Opening the program.', progress: 0 };
      job.work = this.run(job).then(done => { job.state = done; }, (error: unknown) => {
        const code = codeOf(error);
        job.state = { state: 'failed', code, message: code === 'over-limit' ? stopped((error as ToolError).detail) : reasonOf(error) };
      }).finally(() => {
        this.running--;
        this.begin();
      });
    }
  }

  private async run(job: Job) {
    const { space, visitor, plan, stop: { signal } } = job;
    const account = { id: 'job ' + job.id, space, visitor, rights: { write: false, raw: false }, steady: true };
    const progress = ({ progress = 0, total, message }: { progress: number; total?: number; message?: string }) => {
      if (message) job.state = { state: 'running', message, progress: total ? progress / total : 0 };
    };
    const call = async <T>(name: string, input: object): Promise<T> => {
      for (;;) {
        const { content: [answer], isError } = await this.engines.call(account, { name, arguments: input }, { signal, progress });
        const value = JSON.parse((answer as { text: string }).text);
        if (!isError) return value as T;
        // all places are taken by accounts. the job keeps its turn.
        if (value.code !== 'busy') throw new ToolError(value.code, value.message, value.detail);
      }
    };
    try {
      const { context_id } = await call<{ context_id: string }>('context_import', { path: program });
      const done = await call<Finished>('analysis_start', { context_id, ...plan });
      if (done.cancelled && !done.phases.length) throw new ToolError('over-limit', '', 'time');
      await call('context_export_bundle', { context_id, path: result, format: 'raw' });
      const { size } = await new AccountFiles(space).about(result);
      const { depth, functions, references, coverage, cancelled } = done;
      return { state: 'done' as const, complete: !cancelled, depth, functions, references, coverage, size };
    } finally {
      await this.engines.end(account.id);
      // from here on only the result is needed.
      await Promise.all(['library', 'files/' + path.basename(await new AccountFiles(space).target(program))]
        .map(name => fs.rm(path.join(space.folder, name), { recursive: true, force: true })));
    }
  }

  async close() {
    this.closed = true;
    clearInterval(this.timer);
    await Promise.all([...this.rows.keys()].map(id => this.end(id)));
  }
}
