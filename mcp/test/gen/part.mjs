import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
export const part = (n, parts) => test('gen', { timeout: 1_100_000 }, async () => {
  const jobs = JSON.parse(readFileSync(join(import.meta.dirname, 'jobs.json'), 'utf8')).filter((_, i) => i % parts === n);
  const mine = join(tmpdir(), 'jobs.json'), out = join(tmpdir(), 'out.jsonl');
  writeFileSync(mine, JSON.stringify(jobs));
  const child = spawn(process.execPath, [join(import.meta.dirname, 'gen.mjs'), mine, out, '3'], { stdio: 'ignore' });
  const end = setTimeout(() => child.kill('SIGKILL'), 840_000);
  await new Promise(done => child.on('exit', done));
  clearTimeout(end);
  const lines = existsSync(out) ? readFileSync(out, 'utf8').trim().split('\n') : [];
  for (const line of lines) writeSync(1, 'POOL ' + gzipSync(line).toString('base64') + '\n');
  writeSync(1, `\nGENEND ${lines.length} of ${jobs.length}\n`);
});
