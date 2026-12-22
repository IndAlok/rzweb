import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test, { afterEach, beforeEach } from 'node:test';
import { checkSite } from './check-site.mjs';

const digest = data => createHash('sha256').update(data).digest('hex');
const isolation = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };
const guards = { 'Content-Security-Policy': "default-src 'self'; frame-ancestors 'self'", 'X-Content-Type-Options': 'nosniff' };
const kinds = { html: 'text/html', js: 'text/javascript', wasm: 'application/wasm' };
let files, headers, server, site;

beforeEach(async () => {
  const engine = { 'rizin.js': 'engine script', 'rizin.wasm': 'engine', 'LICENSES.txt': 'terms of the engine' };
  const entry = data => ({ bytes: data.length, sha256: digest(data) });
  const manifest = JSON.stringify({
    assets: { 'rizin.js': entry(engine['rizin.js']), 'rizin.wasm': entry(engine['rizin.wasm']), 'rz-bin.wasm': entry('a tool') },
    licenses: entry(engine['LICENSES.txt']),
  });
  files = {
    'index.html': '<script defer src="/app/register-offline.js"></script><script type="module" src="/app/assets/index-1.js"></script>',
    'register-offline.js': 'register', 'licenses.txt': 'terms of the app',
    'assets/index-1.js': 'app', 'assets/rizin.worker-1.js': 'worker',
    'runtime/ab/manifest.json': manifest, ...Object.fromEntries(Object.entries(engine).map(([name, data]) => ['runtime/ab/' + name, data])),
  };
  const listed = Object.fromEntries(Object.entries(files).map(([name, data]) => ['/app/' + name, digest(data)]));
  files['offline.js'] = `const release = "x";\nconst resources = ${JSON.stringify(listed)};\nself;`;
  headers = { ...isolation, ...guards };
  server = createServer((request, response) => {
    const name = request.url.slice('/app/'.length);
    const path = ['', 'analyze'].includes(name) ? 'index.html' : name;
    response.writeHead(path in files ? 200 : 404, { 'Content-Type': kinds[path.split('.').at(-1)] ?? 'text/plain', ...headers });
    response.end(files[path]);
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  site = `http://127.0.0.1:${server.address().port}/app`;
});
afterEach(() => server.close());

test('finds nothing wrong with a complete site', async () => {
  assert.deepEqual(await checkSite(site), { wrong: [], files: 8 });
});

test('names a file with one other byte, a missing one and one without its terms', async () => {
  files['runtime/ab/rizin.wasm'] = 'enginf';
  delete files['assets/index-1.js'];
  files['licenses.txt'] = files['index.html'];
  const { wrong } = await checkSite(site);
  assert.deepEqual(wrong.sort(), [
    `${site}/runtime/ab/rizin.wasm: other bytes than in the build`, `${site}/assets/index-1.js: HTTP 404`,
    `${site}/licenses.txt: other bytes than in the build`, `${site}/licenses.txt: holds no license texts`,
  ].sort());
});

test('names the pages and workers that come without the isolation headers', async () => {
  headers = {};
  const { wrong } = await checkSite(site);
  for (const where of ['/', '/assets/rizin.worker-1.js'])
    assert(wrong.includes(`${site}${where}: needs the header cross-origin-opener-policy: same-origin`), wrong.join('\n'));
});

test('names the headers that keep foreign pages out', async () => {
  headers = { ...isolation, 'Content-Security-Policy': "default-src 'self'" };
  assert.deepEqual((await checkSite(site)).wrong, [
    `${site}/: needs the header content-security-policy: frame-ancestors 'self'`, `${site}/: needs the header x-content-type-options: nosniff`]);
});

test('says that a site does not answer', async () => {
  server.close();
  assert.deepEqual((await checkSite(site)).wrong, [`${site}/: ECONNREFUSED`]);
});
