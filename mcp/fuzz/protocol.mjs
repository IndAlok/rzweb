// what comes over the wire: broken json-rpc on stdio, broken http on a local port, on the hosted server and on the port for a tab.
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newKey } from '../dist/host/accountKey.js';
import { proofOf, readLink } from '../dist/tabLink.js';
import { startHost } from '../test/host.mjs';
import { spawnServer, start } from './client.mjs';
import { mutate, mutateValue, randomFrom, texts } from './random.mjs';
import { internal } from './tools.mjs';

const page = 'https://rzweb.example/app/';
const today = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'fuzz', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} };
const requests = [
  ['initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fuzz', version: '1' } }], ['ping', {}], ['tools/list', {}], ['tools/list', { cursor: 'x' }],
  ['tools/call', { name: 'context_list', arguments: {} }], ['tools/call', { name: 'runtime_info', arguments: {}, _meta: { progressToken: 1 } }], ['tools/call', { name: 'nothing', arguments: {} }],
  ['prompts/list', {}], ['prompts/get', { name: 'triage_binary', arguments: { context_id: 'x' } }], ['resources/list', {}], ['server/discover', { _meta: today }], ['tools/list', { _meta: today }],
  ['tools/call', { name: 'context_list', arguments: {}, _meta: { ...today, progressToken: 'a' } }], ['logging/setLevel', { level: 'debug' }], ['completion/complete', { ref: { type: 'ref/prompt', name: 'x' }, argument: { name: 'a', value: 'b' } }],
];
const notices = [['notifications/initialized', {}], ['notifications/cancelled', { requestId: 5, reason: 'x' }], ['notifications/cancelled', { requestId: 'x' }], ['notifications/progress', { progressToken: 1, progress: 1 }],
  ['notifications/roots/list_changed', {}]];
const plain = value => JSON.parse(JSON.stringify(value));

// a message that is right, partly wrong or no message at all.
function message(random, id) {
  const [method, params] = random.pick(random.chance(0.8) ? requests : notices);
  const whole = { jsonrpc: '2.0', ...(!method.startsWith('notifications') && { id }), method, params: plain(params) };
  const kind = random.below(10);
  if (kind < 2) return JSON.stringify(whole);
  if (kind < 6) return JSON.stringify(mutateValue(random, whole)) ?? '';
  if (kind === 6) { delete whole.params; return JSON.stringify(whole); }
  if (kind === 7) return random.pick(['[]', 'null', '{}', '[1]', '1', '""', '[' + JSON.stringify(whole) + ']', '['.repeat(20000), '{"a":'.repeat(20000), JSON.stringify({ jsonrpc: '2.0', id, result: {} }),
    JSON.stringify({ jsonrpc: '2.0', id, error: { code: 1, message: 'x' } }), JSON.stringify({ ...whole, params: { ...whole.params, arguments: { text: 'x'.repeat(3e6) } } })]);
  return Buffer.from(mutate(random, new TextEncoder().encode(JSON.stringify(whole))));
}

// sends bytes as they are, in pieces, and reads what comes back until nothing more does.
function raw(port, bytes, { cut = 0, seconds = 12 } = {}) {
  return new Promise((resolve, reject) => {
    const parts = [];
    const socket = connect(port, '127.0.0.1', () => {
      if (!cut) return void socket.write(bytes);
      socket.write(bytes.subarray(0, cut));
      setImmediate(() => socket.write(bytes.subarray(cut)));
    });
    let quiet;
    const done = over => {
      clearTimeout(timer);
      clearTimeout(quiet);
      socket.destroy();
      resolve({ over, text: Buffer.concat(parts).toString() });
    };
    const timer = setTimeout(() => done('time'), seconds * 1000);
    socket.on('data', part => { parts.push(part); clearTimeout(quiet); quiet = setTimeout(() => done('quiet'), 80); });
    socket.on('error', error => { if (error.code === 'ECONNREFUSED') { clearTimeout(timer); reject(new Error('Nobody listens any more.')); } else done(error.code); });
    socket.on('close', () => done('closed'));
  });
}

const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD', 'TRACE', 'FOO', 'post', ''];
const values = ['*/*', 'application/json', 'text/html', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', '0', '1', '-1', '5000000', '99999999999999999999', 'NaN', '1e3', 'chunked', 'gzip', 'bytes=0-1', 'null', 'close', 'upgrade',
  'websocket', 'http://localhost', 'https://evil.example', '=?base64?////?=', '2025-06-18', '2026-07-28', '1999-01-01', 'x'.repeat(9000)];

function http(random, { path, method, headers = {}, body = '' }) {
  body = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const all = { host: 'localhost', 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'content-length': String(body.length), connection: 'close', ...headers };
  const names = Object.keys(all);
  for (let left = random.few(4); left > 0; left--) {
    const kind = random.below(5);
    const name = random.pick([...names, 'transfer-encoding', 'expect', 'origin', 'mcp-session-id', 'mcp-protocol-version', 'mcp-method', 'mcp-name', 'x-real-ip', 'cookie', 'range', 'upgrade', 'authorization']);
    if (kind === 0) delete all[name];
    else if (kind === 1) all[name] = random.pick(texts.filter(text => !/[\r\n]/.test(text)));
    else if (kind === 2) all[name] = random.pick(values);
    else if (kind === 3) path = random.pick([path + random.pick(texts), path + '?' + encodeURIComponent(random.pick(values)), path + '/..', '//' + path, path + '/%', path + '%00', 'http://other' + path, '*', path.toUpperCase()]);
    else method = random.pick(methods);
  }
  const lines = [`${method} ${path.replace(/[\r\n]/g, '')} HTTP/1.1`, ...Object.entries(all).map(([name, value]) => `${name}: ${value}`), '', ''];
  let bytes = Buffer.concat([Buffer.from(lines.join('\r\n')), body]);
  if (random.chance(0.08)) bytes = Buffer.from(mutate(random, bytes));
  return { bytes, cut: random.chance(0.2) ? 1 + random.below(bytes.length) : 0 };
}

// every answer is a refusal that says why, or a right one. 5xx is only for a server that is busy.
function wrongAnswer(text, sent) {
  if (!text) return '';
  const [, status] = /^HTTP\/1\.1 (\d{3})/.exec(text) ?? [];
  if (!status) return 'no http: ' + text.slice(0, 300);
  if (/^5/.test(status) && status !== '503') return text.slice(0, 900);
  const body = text.slice(text.indexOf('\r\n\r\n') + 4);
  if (/content-type: text\/html/i.test(text.split('\r\n\r\n')[0])) return '';
  const bad = internal.exec(body);
  return bad && /^4/.test(status) && !sent.includes(bad[0]) ? text.slice(0, 900) : '';
}

async function stdio(random, { finish, fault, count, root }) {
  while (Date.now() < finish && fault.size() < 30) {
    const server = await start(join(root, 'stdio'), [], { limit: 20 });
    try {
      for (let turn = 0; turn < 300 && Date.now() < finish; turn++) {
        const sent = Array.from({ length: 1 + random.few(6) }, () => message(random, random.chance(0.8) ? 1e6 + turn : random.pick([0, -1, '', 'x', 1])));
        count(sent.length);
        for (const one of sent) server.write(Buffer.concat([Buffer.from(one), Buffer.from('\n')]));
        // a right request whose params are missing gets an answer too.
        if (random.chance(0.2)) {
          const method = random.pick(['tools/call', 'tools/list', 'prompts/get', 'ping', 'nothing', '__proto__']);
          const id = 2e6 + turn, text = JSON.stringify({ jsonrpc: '2.0', id, method });
          const answer = server.wait(id, text);
          server.write(text + '\n');
          const { error } = await answer.catch(error => { throw Object.assign(error, { sent: [text] }); });
          // the library of the protocol names a missing part as a list.
          if (error && !error.message.startsWith('[') && internal.test(error.message) && !text.includes(internal.exec(error.message)[0])) fault('unclear', error.message, text);
        }
        try {
          await server.request('ping');
        } catch (error) {
          throw Object.assign(error, { sent });
        }
      }
    } catch (error) {
      fault('stopped', error.message, (error.sent ?? []).map(part => String(part).slice(0, 2000)).join('\n'));
    }
    const wrong = server.wrong.find(text => text.startsWith('no json'));
    if (wrong) fault('stream', wrong, '');
    // what cannot be read is said there in words.
    if (/^\s+at |Uncaught|Unhandled/m.test(server.errors())) fault('log', server.errors().slice(0, 1500), '');
    const ending = await server.close();
    if (ending) fault('end', ending, '');
  }
}

async function overHttp(random, { finish, fault, count }, { port, make, alive, errors }) {
  while (Date.now() < finish && fault.size() < 30) {
    const sent = Array.from({ length: 1 + random.few(8) }, () => http(random, make()));
    count(sent.length);
    try {
      const answers = await Promise.all(sent.map(({ bytes, cut }) => raw(port, bytes, { cut, seconds: 1.5 })));
      answers.forEach(({ text }, at) => {
        const wrong = wrongAnswer(text, sent[at].bytes.toString());
        if (wrong) fault('answer', wrong, sent[at].bytes.toString());
      });
      const wrong = await alive();
      if (wrong) throw new Error('A right request is refused now: ' + wrong);
    } catch (error) {
      return fault('stopped', `${error.message} ${errors()}`, sent.map(({ bytes }) => bytes.toString().slice(0, 3000)).join('\n---\n'));
    }
    if (/^\s+at |Uncaught|Unhandled/m.test(errors())) return fault('log', errors().slice(0, 1500), sent.map(({ bytes }) => bytes.toString().slice(0, 3000)).join('\n---\n'));
  }
}

const rightCall = (path, more = '') => {
  const text = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
  return Buffer.from(`POST ${path} HTTP/1.1\r\nhost: 127.0.0.1\r\ncontent-type: application/json\r\naccept: application/json\r\ncontent-length: ${text.length}\r\nconnection: close\r\n${more}\r\n${text}`);
};
const works = async (port, more) => {
  const { text } = await raw(port, rightCall('/mcp', more));
  return text.includes('"tools":[') ? '' : text.slice(0, 500) || 'no answer';
};
async function until(find, what) {
  for (let left = 300; left; left--) {
    const found = find();
    if (found) return found;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('It did not start: ' + what());
}

async function local(random, run) {
  const server = spawnServer(join(run.root, 'local'), ['--http', '0']);
  try {
    const [, port] = await until(() => /127\.0\.0\.1:(\d+)\/mcp/.exec(server.errors()), server.errors);
    await overHttp(random, run, {
      port, errors: server.errors, alive: () => works(port),
      make: () => ({ path: '/mcp', method: 'POST', body: message(random, 1 + random.below(5)) }),
    });
  } finally { await server.stop(); }
}

async function hosted(random, run) {
  const after = [];
  const host = await startHost({ after: task => after.push(task) }, { limits: { new_accounts_per_day: 1e6, jobs_per_day: 1e6, links_per_day: 1e6, line_s: 5 } });
  try {
    const port = Number(new URL(host.url).port), key = newKey(), auth = `authorization: Bearer ${key}\r\n`;
    const register = JSON.stringify({ client_name: 'fuzz', redirect_uris: ['http://localhost:1/back'] });
    const client = JSON.parse(/\{.*\}/.exec((await raw(port, Buffer.from(`POST /oauth/register HTTP/1.1\r\nhost: localhost\r\ncontent-type: application/json\r\ncontent-length: ${register.length}\r\nconnection: close\r\n\r\n${register}`))).text)[0]).client_id;
    const query = fields => new URLSearchParams(fields).toString();
    const wants = { client_id: client, redirect_uri: 'http://localhost:1/back', response_type: 'code', code_challenge: 'a'.repeat(43), code_challenge_method: 'S256', state: 'x', scope: 'read' };
    const json = value => JSON.stringify(mutateValue(random, value)) ?? '';
    const strange = fields => query(Object.fromEntries(Object.entries(fields).filter(() => random.chance(0.95)).map(([name, value]) => [name, random.chance(0.15) ? random.pick(texts) : value])));
    const name = () => encodeURIComponent((random.chance(0.4) ? 'a.bin' : random.pick(texts)).toWellFormed());
    const routes = [
      () => ({ path: '/mcp', method: 'POST', body: message(random, 1 + random.below(5)) }),
      () => ({ path: '/mcp', method: 'POST', headers: { 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call', 'mcp-name': 'context_list' }, body: json({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'context_list', arguments: {}, _meta: today } }) }),
      () => ({ path: '/files/' + name(), method: random.pick(['PUT', 'GET', 'POST', 'DELETE']), body: random.pick(['', 'hello', 'x'.repeat(70000)]) }),
      () => ({ path: '/files/link/' + name(), method: random.pick(['PUT', 'GET', 'POST']), body: 'hello' }),
      () => ({ path: '/account', method: random.pick(['GET', 'PATCH', 'PATCH', 'DELETE']), body: json({ write: true, commands: false }) }),
      () => ({ path: '/account/apps/' + 'a'.repeat(32), method: random.pick(['PATCH', 'DELETE']), body: json({ write: true, commands: false }) }),
      () => ({ path: '/jobs?' + query({ plan: json({ depth: 1, passes: [], analyses: [] }) }), method: 'POST', body: 'x' }),
      () => ({ path: '/jobs/' + name() + random.pick(['', '/result']), method: random.pick(['GET', 'DELETE']) }),
      () => ({ path: '/links?days=' + name(), method: 'POST', body: random.pick(['', 'hello', 'PK\x03\x04']) }),
      () => ({ path: '/links/' + name(), method: random.pick(['GET', 'DELETE']) }),
      () => ({ path: '/oauth/authorize?' + strange(wants), method: 'GET', headers: { accept: 'text/html' } }),
      () => ({ path: '/oauth/authorize?' + strange(wants), method: 'POST', body: json({ key, write: true, commands: true, describe: random.chance(0.3), refuse: random.chance(0.3), document: { client_id: client } }) }),
      () => ({ path: '/oauth/token', method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: strange({ grant_type: random.pick(['authorization_code', 'refresh_token']), client_id: client, code: 'x', refresh_token: 'rzr_x.y.z', code_verifier: 'a'.repeat(43) }) }),
      () => ({ path: '/oauth/register', method: 'POST', body: json(JSON.parse(register)) }),
      () => ({ path: '/oauth/revoke', method: 'POST', body: json({ token: 'rzr_x.y' }) }),
      () => ({ path: '/oauth/' + name(), method: 'POST' }), () => ({ path: '/.well-known/' + name(), method: 'GET' }),
      () => ({ path: random.pick(['/health', '/privacy', '/', '/' + name()]), method: 'GET', headers: { accept: 'text/html' } }),
    ];
    const said = () => host.errors() + host.log.filter(line => line.includes('"failed"')).join('\n');
    await overHttp(random, run, {
      port, errors: said, alive: () => works(port, auth),
      make: () => { const one = random.pick(routes)(); return { ...one, headers: { authorization: 'Bearer ' + key, ...one.headers } }; },
    });
    if (/"failed"/.test(said())) run.fault('log', said().slice(0, 1500), 'the last ones before the end');
    host.child.kill('SIGTERM');
    const [code] = await Promise.race([host.ended, new Promise(resolve => setTimeout(resolve, 30000, ['no end']))]);
    if (code !== 0) run.fault('end', `after SIGTERM: ${code} ${host.errors()}`, '');
  } finally { for (const task of after.reverse()) await task(); }
}

// the page of another version, or a broken one, that knows the right link.
async function tab(random, { finish, fault, count, root }) {
  const tools = [{ name: 'list_functions', description: 'Lists', inputSchema: { type: 'object', properties: {} } }];
  while (Date.now() < finish && fault.size() < 30) {
    const server = await start(join(root, 'tab'), ['--tab', page], { limit: 20 });
    let sent = [];
    try {
      for (let turn = 0; turn < 40 && Date.now() < finish; turn++) {
        sent = [];
        const state = await server.call('list_functions', {});
        const invite = readLink(JSON.parse(state.result.content[0].text).message);
        if (!invite) throw new Error('no link after the tab has left: ' + JSON.stringify(state).slice(0, 400));
        const nonce = randomUUID();
        const authorization = `Proof ${nonce}.${await proofOf('tab', invite.port, invite.secret, nonce)}`;
        const post = (path, content, headers = {}) => {
          sent.push(`${path} ${content}`.slice(0, 1500));
          count(1);
          return fetch(`http://127.0.0.1:${invite.port}${path}`, { method: 'POST', body: content, headers: { origin: new URL(page).origin, authorization, ...headers }, signal: AbortSignal.timeout(15000) });
        };
        const say = value => random.chance(0.5) ? JSON.stringify(value) : random.chance(0.85) ? JSON.stringify(mutateValue(random, value)) ?? '' : Buffer.from(mutate(random, new TextEncoder().encode(JSON.stringify(value))));
        if (random.chance(0.2)) await (await post('/tab/message', say({ id: 1, asks: true }))).text();
        const response = await post('/tab', say({ hello: { version: 1, tools } }));
        if (response.status !== 200) throw new Error('the tab was not let in: ' + response.status);
        const reader = response.body.getReader();
        let text = '', over = false;
        const reading = (async () => { for (;;) { const { value, done } = await reader.read(); if (done) break; text += Buffer.from(value).toString(); } })().catch(() => {}).finally(() => { over = true; });
        await until(() => over || /"tab":"(\w+)"/.exec(text), () => text);
        const id = /"tab":"(\w+)"/.exec(text)?.[1];
        const listed = await server.request('tools/list');
        if (!Array.isArray(listed.result?.tools)) fault('answer', JSON.stringify(listed).slice(0, 900), sent.join('\n'));
        for (let step = 0; step < 6 && !over; step++) {
          const asked = server.call('list_functions', {});
          asked.catch(() => {});
          await until(() => over || text.includes(`"call"`), () => text);
          const number = Number([...text.matchAll(/"id":(\d+),"call"/g)].at(-1)?.[1] ?? 1);
          await post('/tab/message', say({ id: number, asks: true }), { 'rzweb-tab': id });
          if (!over) await post('/tab/message', say({ id: number, answer: { content: [{ type: 'text', text: '{}' }] } }), { 'rzweb-tab': id });
          // whatever was sent before, a right answer or the end of the tab ends the call.
          if (!over) await post('/tab/message', JSON.stringify({ id: number, answer: { content: [{ type: 'text', text: '{}' }] } }), { 'rzweb-tab': id });
          const answer = await asked;
          if (answer.error || !Array.isArray(answer.result?.content)) fault('answer', JSON.stringify(answer).slice(0, 900), sent.join('\n'));
          text = '';
        }
        await reader.cancel().catch(() => {});
        await reading;
        // the server hears of the end a moment later.
        await until(() => /The tab was closed|has left|no message|different versions|introduce/.test(server.errors().split('A tab is linked.').at(-1)), server.errors);
      }
    } catch (error) {
      fault('stopped', `${error.message} ${error.cause ?? ''} ${server.errors().slice(-1500)}`, sent.join('\n'));
    }
    if (/^\s+at |Uncaught|Unhandled/m.test(server.errors())) fault('log', server.errors().slice(0, 1500), sent.join('\n'));
    for (const text of server.wrong) fault('stream', text, sent.join('\n'));
    const ending = await server.close();
    if (ending) fault('end', ending, sent.join('\n'));
  }
}

const parts = { stdio, local, hosted, tab };

export async function protocolRuns({ seconds, seed, only = '' }) {
  const root = await mkdtemp(join(tmpdir(), 'rzweb-wire-'));
  let faults = 0;
  try {
    for (const [name, run] of Object.entries(parts)) {
      if (!name.includes(only)) continue;
      const found = new Set();
      let sent = 0;
      const fault = (kind, text, input) => {
        const key = kind + text.replace(/\d+|"[^"]*"/g, '').slice(0, 120);
        if (found.has(key)) return;
        found.add(key);
        console.log(`${name}: ${kind}\n  ${text.slice(0, 1500)}\n  sent: ${JSON.stringify(input).slice(0, 3000)}`);
      };
      fault.size = () => found.size;
      await run(randomFrom(seed), { finish: Date.now() + seconds * 1000, fault, count: number => { sent += number; }, root });
      console.log(`${name}: ${sent} messages, ${found.size} faults`);
      faults += found.size;
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
  return faults;
}
