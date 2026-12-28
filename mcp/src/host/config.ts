import { existsSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { engineFolder } from '../engineFolder.js';
import { likely } from '../options.js';

const MiB = 2 ** 20;
const count = z.number().int().positive();

const shape = z.strictObject({
  listen: z.union([z.number().int().min(0).max(65535), z.string().startsWith('/')]).default(8790),
  address: z.url({ protocol: /^https?$/ }).transform(url => new URL(url).origin).optional(),
  store: z.string().default(path.join(os.homedir(), '.rzweb', 'server')),
  // the header in which the proxy puts a visitor's address. a socket always has a proxy.
  visitor_header: z.string().toLowerCase().optional(),
  origins: z.array(z.url()).default(['https://rizin.pages.dev']),
  engine: z.strictObject({ folder: z.string(), manifest: z.string().regex(/^[0-9a-f]{64}$/).optional() }).optional(),
  operator: z.strictObject({ name: z.string(), contact: z.string() }).optional(),
  machine: z.strictObject({ name: z.string().optional(), backup_days: count.optional() }).optional(),
  client_documents: z.boolean().default(false),
  limits: z.strictObject({
    account_mb: count.default(256),
    file_mb: count.default(100),
    idle_days: count.default(14),
    empty_idle_days: count.default(30),
    disk_reserve_mb: z.number().int().nonnegative().default(2048),
    engines: count.default(10),
    engines_mb: count.default(3000),
    engine_mb: count.default(900),
    engine_idle_s: count.default(300),
    engine_hold_s: count.default(2),
    engine_turn_s: count.default(60),
    call_cpu_s: count.default(300),
    call_wait_s: count.default(900),
    calls_per_account: count.default(8),
    line_s: count.default(45),
    new_accounts_per_day: count.default(5),
    connections: count.default(512),
    // page analyses: at once, in line, per visitor, and seconds without a sign of the page.
    jobs: count.default(2),
    jobs_waiting: count.default(20),
    jobs_per_visitor: count.default(2),
    jobs_per_day: count.default(50),
    job_kept_s: count.default(600),
    // shared projects: one, all together, per visitor.
    link_mb: count.default(20),
    links_mb: count.default(4000),
    links_per_day: count.default(20),
  }).prefault({}),
});

type Place = { properties?: Record<string, Place> };
function meant(issue: z.core.$ZodIssue): string {
  if (issue.code !== 'unrecognized_keys') return '';
  const place = issue.path.reduce<Place | undefined>((at, key) => at?.properties?.[String(key)], z.toJSONSchema(shape, { io: 'input' }) as Place);
  const names = issue.keys.flatMap(key => likely(key, Object.keys(place?.properties ?? {})) ?? []);
  return names.length ? `. Did you mean ${names.join(', ')}?` : '';
}

export type Config = ReturnType<typeof readConfig>;

export function readConfig(file: string | undefined) {
  let given: unknown = {};
  if (file) {
    try {
      given = JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      throw new Error(`The config file ${file} cannot be read. ${(error as Error).message}`);
    }
  }
  const { data: values, error } = shape.safeParse(given);
  if (error) throw new Error('The config file is not right. ' + error.issues.map(issue => `${issue.path.join('.') || 'file'}: ${issue.message}${meant(issue)}`).join('. '));
  const { limits, engine, visitor_header, ...rest } = values;
  const found = engine ? { dir: engine.folder, pin: engine.manifest } : engineFolder();
  if (!found.dir) throw new Error('There is no engine. Run npm run engine, or name its folder in the config file.');
  if (!existsSync(found.dir)) throw new Error(`There is no engine in ${found.dir}.`);
  return {
    ...rest,
    visitorHeader: visitor_header ?? (typeof rest.listen === 'string' ? 'x-real-ip' : undefined),
    // engine processes may read real folders only, not through links.
    engine: { dir: realpathSync(found.dir), pin: found.pin },
    idleDays: limits.idle_days,
    emptyDays: limits.empty_idle_days,
    accountsPerDay: limits.new_accounts_per_day,
    connections: limits.connections,
    jobs: { running: limits.jobs, waiting: limits.jobs_waiting, each: limits.jobs_per_visitor, kept: limits.job_kept_s },
    jobsPerDay: limits.jobs_per_day,
    shared: { one: limits.link_mb * MiB, all: limits.links_mb * MiB, reserve: limits.disk_reserve_mb * MiB },
    sharedPerDay: limits.links_per_day,
    space: { limit: limits.account_mb * MiB, fileLimit: limits.file_mb * MiB, reserve: limits.disk_reserve_mb * MiB },
    engines: {
      engines: limits.engines, memory: limits.engines_mb * MiB, engineMemory: limits.engine_mb * MiB, idle: limits.engine_idle_s, hold: limits.engine_hold_s, turn: limits.engine_turn_s,
      callSeconds: limits.call_cpu_s, callWait: limits.call_wait_s, calls: limits.calls_per_account, line: limits.line_s,
    },
  };
}
