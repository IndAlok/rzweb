import { existsSync, readdirSync, readFileSync, writeSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { it } from 'vitest';
import { stripAnsi } from '../../utils/format';
import { containers, fixtures, startSession } from './engine';

type Try = { file: string; level?: number; before?: string[]; call: string; after?: string };
const tests = new URL('../../../../mcp/test/', import.meta.url).pathname;

export const pool = (part: number, parts: number) => it('pool', async () => {
  const say = (word: string, value: unknown) => writeSync(1, `\n${word} ${gzipSync(JSON.stringify(value)).toString('base64')}\n`);
  const jobs = (JSON.parse(readFileSync(tests + 'pool.json', 'utf8')) as { id: string; tries: Try[] }[]).filter((_, index) => index % parts === part);
  const own = readdirSync(tests + 'commands').map(path => ({ path, data: new Uint8Array(readFileSync(tests + 'commands/' + path)) }));
  let session = await startSession(undefined, true);
  const run = async (command: string) => {
    try {
      const r = await session.executeCommandDetailed(command) as unknown as Record<string, string | undefined>;
      return { out: stripAnsi(r.output ?? '').slice(0, 20000), error: r.error, log: stripAnsi(r.stderr ?? '').slice(0, 500) || undefined, advice: r.advice, note: r.note };
    } catch (thrown) { return { out: '', error: 'THROWN ' + thrown }; }
  };
  const attempt = async ({ file, level = 2, call, after: reads }: Try, before: string[]) => {
    const path = [tests + 'commands/' + file, fixtures + '/' + file, containers + '/' + file, tests + file].find(existsSync);
    if (!path) return { good: false, answer: { out: '', error: 'NO FILE' } as Awaited<ReturnType<typeof run>>, was: undefined, after: undefined, prepared: [] };
    const open = () => session.open({ name: file.replace(/.*\//, ''), data: new Uint8Array(readFileSync(path)) }, { enableCache: false, analysisDepth: level, writeMode: true });
    try { await open(); } catch { session = await startSession(undefined, true); await open(); }
    await session.setWriteMode(true);
    await session.projectFiles({ add: own.filter(({ path }) => path !== file) });
    const prepared = [];
    for (const command of before) prepared.push((await run(command)).error);
    const was = reads ? await run(reads) : undefined, answer = await run(call), after = reads ? await run(reads) : undefined;
    const good = !answer.error && !/ERROR/.test(answer.log ?? '') && !/^Usage: /m.test(answer.out) && !prepared.some(Boolean)
      && (after ? !after.error && after.out !== was!.out : !['', '[]', '{}'].includes(answer.out.trim()));
    if (answer.error?.startsWith('THROWN')) session = await startSession(undefined, true);
    return { good, answer, was, after, prepared };
  };
  type Result = Awaited<ReturnType<typeof attempt>>;
  const lines = ({ was, after, answer }: Result) => {
    if (!after) return answer.out;
    const old = new Set(was!.out.split('\n')), now = new Set(after.out.split('\n'));
    return JSON.stringify([[...now].filter(line => !old.has(line)), [...old].filter(line => !now.has(line))]);
  };
  for (const { id, tries } of jobs) {
    say('POOLNOW', id);
    const failed = [];
    for (const job of tries) {
      let kept = job.before ?? [], result = await attempt(job, kept);
      if (!result.good) { failed.push({ ...job, ...result }); continue; }
      // drops the lines before a call that change nothing of its answer.
      for (let size = Math.ceil(kept.length / 2); size; size = size > 1 ? Math.ceil(size / 2) : 0) for (let at = kept.length - size; at > -size; at -= size) {
        const less = kept.filter((_, index) => index < at || index >= at + size);
        if (less.length === kept.length) continue;
        const next = await attempt(job, less);
        if (next.good && lines(next) === lines(result) && Boolean(next.answer.log) <= Boolean(result.answer.log)) { result = next; kept = less; }
      }
      say('POOL', { id, ...job, before: kept, ...result });
      failed.length = 0;
      break;
    }
    if (failed.length) say('POOL', { id, failed: failed.slice(0, 4) });
  }
}, 3_600_000);
