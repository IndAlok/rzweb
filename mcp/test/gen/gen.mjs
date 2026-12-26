// node gen.mjs <jobs.json> <out.jsonl> [workers]: asks the server of S/int for each job until one attempt is good. RZWEB_WASM_DIR from audit-env.
import { fork } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const mcp = join(import.meta.dirname, '../..');
const { RZWEB_FIXTURES: fixtures, RZWEB_CONTAINERS: containers } = process.env, own = mcp + '/test/commands';
if (process.argv[2] === 'worker') {
  const { workspace } = await import(mcp + '/test/client.mjs'), { stripAnsi } = await import(mcp + '/dist/command.js');
  const { client, call } = await workspace({ after() {} }, true, true);
  let context_id;
  const beat = () => process.send({ beat: 1 });
  const run = async command => {
    beat();
    const { content: [{ text }], isError } = await client.callTool({ name: 'command', arguments: { context_id, command } }, undefined, { timeout: 300_000 });
    const { output = '', message, log, advice, note } = JSON.parse(text);
    return { out: stripAnsi(output).slice(0, 20000), error: isError ? message ?? 'error' : undefined, log: stripAnsi(log ?? '').slice(0, 500) || undefined, advice, note };
  };
  const attempt = async ({ file, level = 2, call: line, after: reads }, before) => {
    const path = [own, fixtures, containers, mcp + '/test'].map(d => join(d, file)).find(existsSync);
    if (!path) return { good: false, answer: { out: '', error: 'NO FILE' }, prepared: [] };
    if (context_id) await call('context_close', { context_id }).catch(() => {});
    beat();
    ({ context_id } = await call('context_create', { path, analysis_depth: level || undefined }));
    if (level) await call('analysis_start', { context_id, depth: level });
    const words = [...before, line, reads ?? ''].join('\n');
    for (const name of readdirSync(own)) if (name !== file && words.includes(name)) await call('attach_file', { context_id, path: join(own, name) });
    const prepared = [];
    for (const command of before) prepared.push((await run(command)).error);
    const was = reads ? await run(reads) : undefined, answer = await run(line), after = reads ? await run(reads) : undefined;
    const good = !answer.error && !/ERROR/.test(answer.log ?? '') && !/^Usage: /m.test(answer.out) && !prepared.some(Boolean)
      && (after ? !after.error && after.out !== was.out : !['', '[]', '{}'].includes(answer.out.trim()));
    return { good, answer, was, after, prepared };
  };
  const lines = ({ was, after, answer }) => {
    if (!after) return answer.out;
    const old = new Set(was.out.split('\n')), now = new Set(after.out.split('\n'));
    return JSON.stringify([[...now].filter(x => !old.has(x)), [...old].filter(x => !now.has(x))]);
  };
  process.on('message', async ({ id, tries, skip }) => {
    const failed = [];
    for (const [at, job] of tries.entries()) {
      if (at < skip) continue;
      process.send({ at });
      try {
        let kept = job.before ?? [], result = await attempt(job, kept);
        // lines before a call that cannot run are left out, the others may be enough.
        if (!result.good && result.prepared.some(Boolean)) { kept = kept.filter((_, i) => !result.prepared[i]); result = await attempt(job, kept); }
        if (!result.good) { failed.push({ ...job, before: kept, ...result }); continue; }
        for (let size = Math.ceil(kept.length / 2); size; size = size > 1 ? Math.ceil(size / 2) : 0) for (let i = kept.length - size; i > -size; i -= size) {
          const less = kept.filter((_, n) => n < i || n >= i + size);
          if (less.length === kept.length) continue;
          const next = await attempt(job, less);
          if (next.good && lines(next) === lines(result) && Boolean(next.answer.log) <= Boolean(result.answer.log)) { result = next; kept = less; }
        }
        process.send({ done: { id, ...job, before: kept, ...result, reads: job.after } });
        return;
      } catch (error) { failed.push({ ...job, answer: { out: '', error: 'THROWN ' + error }, prepared: [] }); }
    }
    process.send({ done: { id, failed: failed.slice(0, 4) } });
  });
  process.send({ ready: 1 });
} else {
  const [, , jobsPath, out, count = '3'] = process.argv;
  const have = new Set(existsSync(out) ? readFileSync(out, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l).id) : []);
  const jobs = JSON.parse(readFileSync(jobsPath, 'utf8')).filter(({ id }) => !have.has(id));
  const start = () => {
    let job, skip = 0, timer;
    const child = fork(process.argv[1], ['worker'], { silent: false });
    const next = () => { clearTimeout(timer); job = jobs.shift(); skip = job?.skip ?? 0; job ? child.send({ ...job, skip }) : child.kill(); if (job) arm(); };
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => child.kill('SIGKILL'), 20_000); };
    child.on('message', m => {
      if (m.at !== undefined) skip = m.at;
      if (m.done) { appendFileSync(out, JSON.stringify(m.done) + '\n'); next(); } else if (m.ready) next(); else arm();
    });
    child.on('exit', () => {
      clearTimeout(timer);
      if (!job) return;
      if (skip + 1 < job.tries.length) jobs.unshift({ ...job, skip: skip + 1 }); else appendFileSync(out, JSON.stringify({ id: job.id, failed: [{ ...job.tries[skip], answer: { out: '', error: 'HUNG' }, prepared: [] }] }) + '\n');
      start();
    });
  };
  for (let i = 0; i < Number(count); i++) start();
}
