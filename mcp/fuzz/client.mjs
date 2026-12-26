// a client of the real server that may send anything, also what no library would.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url));

export async function start(folder, flags = [], { limit = 60 } = {}) {
  const child = spawn(process.execPath, [entry, ...flags], { env: { ...process.env, RZWEB_CONTEXT_DIR: folder }, stdio: ['pipe', 'pipe', 'pipe'] });
  const waiting = new Map();
  // both sides may write at the same time, so an answer can still come.
  const cancelled = new Set();
  const wrong = [];
  const seen = { answers: 0, notices: 0, longest: 0 };
  let errors = '', rest = '', last = 0;
  const exit = once(child, 'exit').then(([code, signal]) => {
    for (const { reject } of waiting.values()) reject(new Error(`the server ended with ${code ?? signal}. ${errors.slice(-2000)}`));
    waiting.clear();
    return { code, signal };
  });
  child.stdin.on('error', () => {});
  child.stderr.setEncoding('utf8').on('data', text => { errors = (errors + text).slice(-20000); });
  child.stdout.setEncoding('utf8').on('data', text => {
    const lines = (rest + text).split('\n');
    rest = lines.pop();
    for (const line of lines) {
      let message;
      try { message = JSON.parse(line); } catch { wrong.push('no json: ' + line.slice(0, 200)); continue; }
      if (message.method) { seen.notices++; continue; }
      seen.answers++;
      const entry = waiting.get(message.id);
      if (!entry) { if (message.id !== undefined && message.id !== null && !cancelled.has(message.id)) wrong.push('an answer nobody waits for: ' + line.slice(0, 200)); continue; }
      waiting.delete(message.id);
      entry.resolve(message);
    }
  });
  const write = text => child.stdin.write(text);
  const wait = (id, what, seconds = limit) => new Promise((resolve, reject) => {
    const since = Date.now();
    const timer = setTimeout(() => { waiting.delete(id); reject(new Error(`no answer after ${seconds} seconds: ${what.slice(0, 600)}`)); }, seconds * 1000);
    waiting.set(id, {
      resolve(message) { clearTimeout(timer); seen.longest = Math.max(seen.longest, Date.now() - since); resolve(message); },
      reject(error) { clearTimeout(timer); reject(error); },
    });
  });
  const request = (method, params, id = ++last) => {
    const text = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    const answer = wait(id, text);
    write(text + '\n');
    return Object.assign(answer, { id });
  };
  const tell = (method, params) => write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
  // nobody waits for the answer to a request that was cancelled.
  const cancel = id => {
    waiting.get(id)?.resolve({ cancelled: true });
    waiting.delete(id);
    cancelled.add(id);
    tell('notifications/cancelled', { requestId: id });
  };
  await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fuzz', version: '1' } });
  tell('notifications/initialized');
  return {
    child, write, wait, request, tell, cancel, wrong, seen, exit, errors: () => errors, open: () => waiting.size,
    call: (name, args) => request('tools/call', { name, arguments: args }),
    memory() {
      try { return Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${child.pid}/status`, 'utf8'))?.[1] ?? 0) / 1024; } catch { return 0; }
    },
    // whether it ends by itself once nobody writes to it any more.
    async close() {
      child.stdin.end();
      const timer = setTimeout(() => child.kill('SIGKILL'), 20000);
      const { code, signal } = await exit;
      clearTimeout(timer);
      return signal ? 'it did not end within 20 seconds after its input' : code ? `it ended with ${code}. ${errors.slice(-1000)}` : '';
    },
  };
}

// a server that talks over a port. what it says about itself is all there is to read.
export function spawnServer(folder, flags) {
  const child = spawn(process.execPath, [entry, ...flags], { env: { ...process.env, RZWEB_CONTEXT_DIR: folder }, stdio: ['ignore', 'ignore', 'pipe'] });
  const ended = once(child, 'exit');
  let errors = '';
  child.stderr.setEncoding('utf8').on('data', text => { errors = (errors + text).slice(-20000); });
  return { child, errors: () => errors, stop: async () => { child.kill(); await ended; } };
}
