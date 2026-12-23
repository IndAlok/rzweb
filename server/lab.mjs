import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { createReadStream, createWriteStream, rmSync } from 'node:fs';
import { chmod, mkdir, readFile, rename, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { pipeline as join } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';

const { env } = process;
const random = size => randomBytes(size).toString('hex');
const secret = env.LAB_SECRET || random(16);
const key = env.LAB_KEY || random(32);
const until = Number(env.LAB_UNTIL) * 1000 || Date.now() + 8 * 3600e3;
const listen = env.LAB_LISTEN || '8791';
const address = env.LAB_ADDRESS || 'http://127.0.0.1:' + listen;
const store = path.resolve(env.LAB_FOLDER || 'lab', 'files');

const MiB = 2 ** 20;
const limits = { file: 128 * MiB, total: (env.LAB_LIMIT_MB || 1024) * MiB, files: 5000, runs: 200, script: 8 * MiB, report: 4 * MiB, line: 8000, wait: 50 };
const types = {
  html: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', wasm: 'application/wasm',
  json: 'application/json', map: 'application/json', webmanifest: 'application/manifest+json', svg: 'image/svg+xml',
  png: 'image/png', txt: 'text/plain; charset=utf-8',
};
// the headers of public/_headers, without the rules for foreign pages.
const isolation = {
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-embedder-policy': 'require-corp',
  'cross-origin-resource-policy': 'cross-origin',
};
// plain runs skip them: safari 15 on browserstack quits on a page with these headers.
const headersOf = run => run.plain ? {} : isolation;

const files = new Map();
const runs = new Map();
let used = 0;

class Refused extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const same = (a, b) => timingSafeEqual(...[a, b].map(text => createHash('sha256').update(text).digest()));
const answer = (res, status, body, headers) =>
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers }).end(JSON.stringify(body));

// unpacked request bytes. nothing more is read once check refuses.
async function* body(req, check) {
  const encoding = req.headers['content-encoding'];
  if (encoding && encoding !== 'gzip') throw new Refused(415, 'Send the file as it is or with gzip.');
  if (!encoding) check(Number(req.headers['content-length'] ?? 0));
  const source = encoding ? join(req, createGunzip(), () => {}) : req;
  let bytes = 0;
  for await (const chunk of source.iterator({ destroyOnReturn: false })) {
    check(bytes += chunk.length);
    yield chunk;
  }
}

async function receiveFile(name, req) {
  const before = () => files.get(name)?.bytes ?? 0;
  if (!files.has(name) && files.size >= limits.files) throw new Refused(413, `The lab takes ${limits.files} files.`);
  const temporary = path.join(store, random(8));
  const hash = createHash('sha256');
  let bytes = 0;
  try {
    await pipeline(body(req, size => {
      if (size > limits.file) throw new Refused(413, `A file can have ${limits.file / MiB} MiB.`);
    }), async function* (chunks) {
      for await (const chunk of chunks) {
        hash.update(chunk);
        bytes += chunk.length;
        used += chunk.length;
        if (used - before() > limits.total) throw new Refused(413, `The lab holds ${limits.total / MiB} MiB.`);
        yield chunk;
      }
    }, createWriteStream(temporary));
    const target = path.join(store, name);
    await mkdir(path.dirname(target), { recursive: true });
    await rename(temporary, target);
  } catch (error) {
    used -= bytes;
    throw error;
  } finally {
    await rm(temporary, { force: true });
  }
  used -= before();
  const file = { bytes, sha256: hash.digest('hex') };
  files.set(name, file);
  return file;
}

async function receiveScript(req) {
  const chunks = [];
  for await (const chunk of body(req, size => {
    if (size > limits.script) throw new Refused(413, `A script can have ${limits.script / MiB} MiB.`);
  })) chunks.push(chunk);
  return Buffer.concat(chunks);
}

// a device may still have storage and an offline worker from an earlier run, so clear them first.
const clean = `<!doctype html><title>lab</title><script>
(async () => {
  let workers = [];
  try {
    workers = await navigator.serviceWorker.getRegistrations();
    for (const worker of workers) await worker.unregister();
    for (const name of await caches.keys()) await caches.delete(name);
    localStorage.clear();
    for (const { name } of await indexedDB.databases()) {
      await new Promise(resolve => { Object.assign(indexedDB.deleteDatabase(name), { onsuccess: resolve, onerror: resolve, onblocked: resolve }); });
    }
  } catch (error) { console.warn(error); }
  location.replace(workers.length && !location.search ? '?again' : '/');
})();
</script>`;

function enter(name, res) {
  if (!runs.has(name)) throw new Refused(404, 'There is no run with this name.');
  res.writeHead(200, {
    'content-type': types.html, 'cache-control': 'no-store',
    'set-cookie': `rzweb_lab=${secret}.${name}; Path=/; Max-Age=${Math.ceil((until - Date.now()) / 1000)}; HttpOnly; `
      // firefox 115 treats what a srcdoc frame loads as cross-site.
      + (address.startsWith('https:') ? 'SameSite=None; Secure' : 'SameSite=Lax'),
  }).end(clean);
}

async function report(run, query, res) {
  const after = Number(query.get('after')) || 0;
  const wait = Math.min(Number(query.get('wait')) || 0, limits.wait) * 1000;
  if (wait && !run.result && run.lines.length <= after) {
    await once(run.news, 'line', { signal: AbortSignal.timeout(wait) }).catch(() => {});
  }
  const { result, seen } = run;
  answer(res, 200, { result, seen, lines: run.lines.slice(after) });
}

async function manage(req, res, [kind, ...rest], query) {
  const name = rest.join('/');
  if (kind === 'run' && req.method === 'GET') return enter(name, res);
  if (!same(req.headers.authorization ?? '', 'Bearer ' + key)) throw new Refused(401, 'This needs the key of the lab.');
  const known = { files, run: runs, report: runs }[kind];
  if (!kind && req.method === 'GET') {
    return answer(res, 200, {
      until: new Date(until), bytes: used,
      files: Object.fromEntries([...files].map(([file, { sha256 }]) => [file, sha256])),
      runs: Object.fromEntries([...runs].map(([run, { result }]) => [run, result])),
    });
  }
  if (req.method === 'PUT' && kind === 'files') {
    if (!/^(site|test)$/.test(rest[0]) || rest.length < 2 || rest.some(part => !part || part === '.' || part === '..' || /[\0/]/.test(part))) {
      throw new Refused(400, 'A file needs a path below site/ or test/.');
    }
    return answer(res, 200, await receiveFile(name, req));
  }
  if (req.method === 'PUT' && kind === 'run') {
    if (!/^[\w-]{1,64}$/.test(name)) throw new Refused(400, 'A name has up to 64 letters, digits, - and _.');
    if (!runs.has(name) && runs.size >= limits.runs) throw new Refused(413, `The lab takes ${limits.runs} runs. Delete one.`);
    runs.set(name, { script: await receiveScript(req), plain: query.has('plain'), lines: [], size: 0, result: null, seen: null, offline: false, unsigned: '', late: '', waits: false, news: new EventEmitter() });
    return answer(res, 200, { open: `${address}/lab/${secret}/run/${name}` });
  }
  if (!known?.has(name)) throw new Refused(404, 'There is nothing with this name.');
  if (req.method === 'GET' && kind === 'report') return report(runs.get(name), query, res);
  if (req.method !== 'DELETE' || kind === 'report') throw new Refused(405, 'This is not possible here.');
  if (kind === 'files') {
    used -= files.get(name).bytes;
    await rm(path.join(store, name), { force: true });
  }
  known.delete(name);
  answer(res, 200, { deleted: name });
}

function record(run, search) {
  let text;
  try {
    text = decodeURIComponent(search.slice(1));
  } catch {
    throw new Refused(400, 'This text is damaged.');
  }
  const line = { at: Date.now(), text: text.slice(0, limits.line) };
  run.size += 100 + line.text.length;
  if (run.size <= limits.report) run.lines.push(line);
  if (text.startsWith('cached ')) run.offline = true;
  if (text === 'server online') Object.assign(run, { offline: false, unsigned: '' });
  if (text === 'signatures gone' || text === 'signatures missing') Object.assign(run, { unsigned: text, late: '' });
  if (text.startsWith('hold ')) Object.assign(run, { late: `assets/${text.slice(5)}-`, waits: true });
  if (text === 'let go') {
    run.waits = false;
    run.news.emit('go');
  }
  if (/^(PASS|FAIL)/.test(text)) run.result = text;
  run.news.emit('line');
}

async function serve(run, req, res, name, search) {
  run.seen = Date.now();
  if (name === 'log') {
    record(run, search);
    return res.writeHead(204, headersOf(run)).end();
  }
  if (name === '.lab/run.mjs') {
    return res.writeHead(200, { ...headersOf(run), 'content-type': types.js, 'cache-control': 'no-store' }).end(run.script);
  }
  let found = 'test/' + name;
  const late = run.late && name.startsWith(run.late);
  if (late && run.waits) await once(run.news, 'go', { signal: AbortSignal.timeout(limits.wait * 1000) }).catch(() => {});
  let cut = false;
  if (!files.has(found)) {
    // signatures and plugins are not in the offline copy.
    const data = name.startsWith('runtime/data/');
    if (!late && data && run.unsigned === 'signatures missing') throw new Refused(404, 'There is no such file.');
    if (!late && !data && run.offline) throw new Refused(503, 'The run is offline.');
    cut = !late && data && !!run.unsigned;
    found = 'site/' + name;
  }
  // unknown addresses get the page, like on the site.
  const page = !name || (!files.has(found) && req.headers.accept?.includes('text/html'));
  if (page) found = 'site/index.html';
  const file = files.get(found);
  if (!file) throw new Refused(404, page ? 'The lab has no build yet.' : 'There is no such file.');
  const headers = {
    ...headersOf(run), 'content-type': page ? types.html : types[path.extname(found).slice(1)] ?? 'application/octet-stream',
    'cache-control': 'no-cache', 'x-robots-tag': 'noindex',
  };
  const target = path.join(store, found);
  if (page) return res.writeHead(200, headers).end(await readFile(target, 'utf8') + '<script type="module" src="/.lab/run.mjs"></script>');
  headers.etag = `"${file.sha256}"`;
  if (req.headers['if-none-match']?.includes(headers.etag)) return res.writeHead(304, headers).end();
  res.writeHead(200, { ...headers, 'content-length': file.bytes });
  // fake a lost connection. without a first byte the proxy would answer itself.
  if (cut) return res.write(' ', () => res.destroy());
  if (req.method === 'HEAD') return res.end();
  await pipeline(createReadStream(target), res);
}

async function handle(req, res) {
  let url, parts;
  try {
    url = new URL('http://lab' + req.url);
    parts = url.pathname.slice(1).split('/').map(decodeURIComponent);
  } catch {
    throw new Refused(400, 'This address is damaged.');
  }
  if (parts[0] === 'lab') {
    if (!same(parts[1] ?? '', secret)) throw new Refused(404, 'There is nothing here.');
    return manage(req, res, parts.slice(2), url.searchParams);
  }
  const [, given, name] = /(?:^|; )rzweb_lab=([^.;]*)\.([^;]*)/.exec(req.headers.cookie ?? '') ?? [];
  const run = same(given ?? '', secret) && runs.get(name);
  if (!run) {
    return answer(res, 404, { error: 'This run has ended.' }, { 'set-cookie': 'rzweb_lab=; Path=/; Max-Age=0' });
  }
  if (!['GET', 'HEAD'].includes(req.method)) throw new Refused(405, 'This is not possible here.');
  await serve(run, req, res, parts.join('/'), url.search);
}

const server = createServer({ maxHeaderSize: 2 ** 16, requestTimeout: 15 * 60e3 }, (req, res) => handle(req, res).catch(error => {
  if (res.headersSent || res.destroyed) return res.destroy();
  if (!error.status) console.error(error);
  // a refused body was not read to its end, so close the connection.
  answer(res, error.status ?? 500, { error: error.status ? error.message : 'The lab failed.' }, { connection: 'close' });
}));

function end() {
  server.close();
  server.closeAllConnections();
  rmSync(store, { recursive: true, force: true });
  process.exit();
}

const socket = listen.includes('/');
rmSync(store, { recursive: true, force: true });
if (socket) rmSync(listen, { force: true });
await mkdir(store, { recursive: true });
setTimeout(end, until - Date.now());
process.on('SIGTERM', end).on('SIGINT', end);
await once(server.listen(...socket ? [listen] : [Number(listen), '127.0.0.1']), 'listening');
// the web server is in the group of the socket.
if (socket) await chmod(listen, 0o660);
if (!env.LAB_SECRET) console.log(`LAB_URL=${address}/lab/${secret}\nLAB_KEY=${key}`);
