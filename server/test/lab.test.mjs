import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const program = fileURLToPath(new URL('../lab.mjs', import.meta.url));
const ended = [];
after(async () => { for (const end of ended) await end(); });

async function freePort() {
  const probe = net.createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  return port;
}

async function open(extra = {}) {
  const folder = await mkdtemp(path.join(tmpdir(), 'lab-'));
  const port = await freePort();
  const lab = spawn(process.execPath, [program], {
    env: { LAB_FOLDER: folder, LAB_LISTEN: String(port), ...extra }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  ended.push(async () => { lab.kill('SIGKILL'); await rm(folder, { recursive: true, force: true }); });
  let text = '';
  for await (const chunk of lab.stdout) if ((text += chunk).includes('LAB_KEY=') && text.endsWith('\n')) break;
  const url = /LAB_URL=(.*)/.exec(text)[1], key = /LAB_KEY=(.*)/.exec(text)[1];
  const root = new URL(url).origin;
  const ask = (method, name, body, headers) => fetch(url + name, { method, body, headers: { authorization: 'Bearer ' + key, ...headers } });
  const enter = async name => {
    const page = await fetch(`${url}/run/${name}`);
    const cookie = page.headers.get('set-cookie').split(';')[0];
    return (target, headers) => fetch(root + target, { redirect: 'manual', headers: { cookie, ...headers } });
  };
  return { folder, port, lab, url, key, root, ask, enter };
}

async function ready(lab) {
  await lab.ask('PUT', '/files/site/index.html', '<div id="root"></div>');
  await lab.ask('PUT', '/files/site/assets/app.js', 'app()');
  await lab.ask('PUT', '/files/test/suite/kit.mjs', 'export {}');
  assert.equal((await lab.ask('PUT', '/run/phone', 'import "/suite/kit.mjs"')).status, 200);
  return lab.enter('phone');
}

test('a device gets the build at the root, with the suite of its run', async () => {
  const lab = await open();
  const get = await ready(lab);
  const page = await get('/');
  assert.equal(await page.text(), '<div id="root"></div><script type="module" src="/.lab/run.mjs"></script>');
  assert.equal(page.headers.get('cross-origin-opener-policy'), 'same-origin');
  assert.equal(page.headers.get('cross-origin-embedder-policy'), 'require-corp');
  const script = await get('/.lab/run.mjs');
  assert.equal(script.headers.get('content-type'), 'text/javascript');
  assert.equal(await script.text(), 'import "/suite/kit.mjs"');
  assert.equal(await (await get('/suite/kit.mjs')).text(), 'export {}');
  assert.equal(await (await get('/index.html')).text(), '<div id="root"></div>');
  const app = await get('/assets/app.js');
  assert.equal(app.headers.get('content-type'), 'text/javascript');
  assert.equal(await app.text(), 'app()');
  assert.equal((await get('/assets/app.js', { 'if-none-match': 'W/' + app.headers.get('etag') })).status, 304);
  assert.match(await (await get('/analyze', { accept: 'text/html' })).text(), /run\.mjs/);
  assert.equal((await get('/assets/gone.js')).status, 404);
});

test('a run can ask for a page without isolation, the others keep it', async () => {
  const lab = await open();
  const isolated = await ready(lab);
  assert.equal((await lab.ask('PUT', '/run/plain?plain', 'plain()')).status, 200);
  const plain = await lab.enter('plain');
  for (const target of ['/', '/assets/app.js', '/.lab/run.mjs', '/log?hello']) {
    for (const header of ['cross-origin-opener-policy', 'cross-origin-embedder-policy']) {
      assert.equal((await plain(target)).headers.get(header), null, target);
      assert.ok((await isolated(target)).headers.get(header), target);
    }
  }
});

test('a frame without an address of its own belongs to the run on a site with https', async () => {
  for (const [address, rule] of [['https://lab.test', /; SameSite=None; Secure$/], ['http://lab.test', /; SameSite=Lax$/]]) {
    const lab = await open({ LAB_ADDRESS: address });
    const local = lab.url.replace(address, 'http://127.0.0.1:' + lab.port);
    await fetch(local + '/run/phone', { method: 'PUT', body: '1', headers: { authorization: 'Bearer ' + lab.key } });
    assert.match((await fetch(local + '/run/phone')).headers.get('set-cookie'), rule);
  }
});

test('nobody gets in without the address, and nobody changes the lab without its key', async () => {
  const lab = await open();
  await ready(lab);
  const { secret } = /\/lab\/(?<secret>.*)/.exec(lab.url).groups;
  for (const cookie of ['', `rzweb_lab=${secret}.other`, 'rzweb_lab=' + '0'.repeat(32) + '.phone']) {
    const refused = await fetch(lab.root + '/', { headers: { cookie } });
    assert.equal(refused.status, 404, cookie);
    assert.match(refused.headers.get('set-cookie'), /^rzweb_lab=; .*Max-Age=0/);
  }
  assert.equal((await fetch(lab.root + '/lab/' + '0'.repeat(32) + '/run/phone')).status, 404);
  assert.equal((await fetch(lab.url + '/run/other')).status, 404);
  for (const authorization of ['', 'Bearer ' + secret, 'Bearer ' + lab.key.slice(1)]) {
    for (const [method, name] of [['GET', ''], ['PUT', '/files/site/index.html'], ['PUT', '/run/phone'], ['GET', '/report/phone'], ['DELETE', '/run/phone']]) {
      const refused = await fetch(lab.url + name, { method, headers: { authorization }, body: method === 'PUT' ? 'x' : undefined });
      assert.equal(refused.status, 401, method + ' ' + name);
    }
  }
  const { files } = await (await lab.ask('GET', '')).json();
  assert.deepEqual(Object.keys(files), ['site/index.html', 'site/assets/app.js', 'test/suite/kit.mjs']);
});

test('a path never leads out of the folder', async () => {
  const lab = await open();
  const put = name => new Promise((resolve, reject) => {
    const request = http.request({ port: lab.port, method: 'PUT', path: new URL(lab.url).pathname + name, headers: { authorization: 'Bearer ' + lab.key } });
    request.on('response', response => resolve(response.resume().statusCode)).on('error', reject).end('x');
  });
  for (const name of ['/files/../../x', '/files/site/../../x', '/files/site/%2e%2e/%2e%2e/x', '/files/site/..%2f..%2fx', '/files/site//x', '/files/other/x', '/files/site', '/files/site/a%00b', '/files/site/%ff']) {
    assert.ok([400, 401, 404].includes(await put(name)), name);
  }
  assert.deepEqual(await readdir(lab.folder), ['files']);
  assert.deepEqual(await readdir(path.join(lab.folder, 'files')), []);
  assert.equal(await put('/files/site/a%20b/.known'), 200);
});

test('a file above the limit is refused, packed or not, and a broken upload leaves nothing', async () => {
  const lab = await open();
  const large = await new Promise((resolve, reject) => {
    const headers = { authorization: 'Bearer ' + lab.key, 'content-length': 129 * 2 ** 20 };
    const request = http.request(lab.url + '/files/site/large', { method: 'PUT', headers });
    request.on('response', resolve).on('error', reject).write('x');
  });
  assert.equal(large.statusCode, 413);
  large.destroy();
  const zeros = gzipSync(Buffer.alloc(129 * 2 ** 20));
  const bomb = await lab.ask('PUT', '/files/site/bomb', zeros, { 'content-encoding': 'gzip' });
  assert.equal(bomb.status, 413);
  assert.match((await bomb.json()).error, /128 MiB/);
  const half = net.connect(lab.port, '127.0.0.1');
  half.write(`PUT ${new URL(lab.url).pathname}/files/site/half HTTP/1.1\r\nhost: x\r\nauthorization: Bearer ${lab.key}\r\ncontent-length: 100\r\n\r\nhalf`);
  await new Promise(resolve => setTimeout(resolve, 300));
  half.destroy();
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.deepEqual(await readdir(path.join(lab.folder, 'files')), []);
  assert.deepEqual((await (await lab.ask('GET', '')).json()).files, {});
  const packed = await lab.ask('PUT', '/files/site/app.js', gzipSync('app()'), { 'content-encoding': 'gzip' });
  assert.deepEqual(await packed.json(), { bytes: 5, sha256: createHash('sha256').update('app()').digest('hex') });
});

test('files that arrive at once count together', async () => {
  const lab = await open({ LAB_LIMIT_MB: '8' });
  const file = gzipSync(Buffer.alloc(3 * 2 ** 20));
  const put = name => lab.ask('PUT', '/files/site/' + name, file, { 'content-encoding': 'gzip' });
  const all = await Promise.all(['a', 'b', 'c', 'd'].map(put));
  assert.ok(all.filter(({ status }) => status === 200).length <= 2);
  const used = async () => (await (await lab.ask('GET', '')).json()).bytes;
  for (let i = 0; i < 3; i++) await put('a');
  await lab.ask('DELETE', '/files/site/b');
  await lab.ask('DELETE', '/files/site/c');
  await lab.ask('DELETE', '/files/site/d');
  assert.equal((await put('a')).status, 200);
  assert.equal((await put('b')).status, 200);
  assert.equal(await used(), 6 * 2 ** 20);
  assert.equal((await put('c')).status, 413);
  assert.equal(await used(), 6 * 2 ** 20);
});

test('a device that never stops talking does not fill the memory', async () => {
  const lab = await open();
  const get = await ready(lab);
  for (let i = 0; i < 700; i++) await get('/log?' + 'x'.repeat(9000));
  await get('/log?FAIL%20too%20much');
  const { result, lines } = await (await lab.ask('GET', '/report/phone')).json();
  assert.equal(result, 'FAIL too much');
  const size = lines.reduce((sum, { text }) => sum + text.length, 0);
  assert.ok(size > 3e6 && size < 4.3e6, String(size));
});

test('a report waits for the next words of the device and ends with the result', async () => {
  const lab = await open();
  const get = await ready(lab);
  const report = async query => (await lab.ask('GET', '/report/phone' + query)).json();
  assert.deepEqual(await report(''), { result: null, seen: null, lines: [] });
  const next = report('?after=0&wait=20');
  assert.equal((await get('/log?' + encodeURIComponent('ok größe & more'))).status, 204);
  assert.deepEqual((await next).lines.map(({ text }) => text), ['ok größe & more']);
  const start = Date.now();
  assert.deepEqual((await report('?after=1&wait=1')).lines, []);
  assert.ok(Date.now() - start >= 900);
  await get('/log?PASS%20page');
  const last = await report('?after=1&wait=20');
  assert.equal(last.result, 'PASS page');
  assert.ok(last.seen > start);
  assert.equal((await get('/log?%ff')).status, 400);
});

test('a run can be offline for the build, never for its suite', async () => {
  const lab = await open();
  const get = await ready(lab);
  await lab.ask('PUT', '/files/site/runtime/data/1a', 'names');
  await get('/log?cached%203%20assets');
  assert.equal((await get('/assets/app.js')).status, 503);
  assert.equal((await get('/')).status, 503);
  assert.equal(await (await get('/runtime/data/1a')).text(), 'names');
  assert.equal((await get('/suite/kit.mjs')).status, 200);
  await get('/log?server%20online');
  assert.equal((await get('/assets/app.js')).status, 200);
});

test('a run can lose the connection to the signatures, or find them gone', async () => {
  const lab = await open();
  const get = await ready(lab);
  await lab.ask('PUT', '/files/site/runtime/data/1a', 'names');
  const names = async () => (await get('/runtime/data/1a')).text();
  await get('/log?signatures%20gone');
  await assert.rejects(names(), TypeError);
  assert.equal((await get('/assets/app.js')).status, 200);
  await get('/log?signatures%20missing');
  assert.equal((await get('/runtime/data/1a')).status, 404);
  await get('/log?server%20online');
  assert.equal(await names(), 'names');
});

test('a run can hold back one file of the build, which then comes also while the rest is offline', async () => {
  const lab = await open();
  const get = await ready(lab);
  await lab.ask('PUT', '/files/site/assets/Page-1a.js', 'page()');
  await get('/log?cached%203%20assets');
  assert.equal((await get('/assets/Page-1a.js')).status, 503);
  await get('/log?hold%20Page');
  let came = false;
  const held = get('/assets/Page-1a.js').then(answer => { came = true; return answer; });
  assert.equal((await get('/assets/app.js')).status, 503);
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(came, false);
  await get('/log?let%20go');
  assert.equal(await (await held).text(), 'page()');
  assert.equal((await get('/assets/Page-1a.js')).status, 200);
});

test('the lab ends at its time and keeps nothing', async () => {
  const lab = await open({ LAB_UNTIL: String(Date.now() / 1000 + 3) });
  await ready(lab);
  assert.deepEqual(await readdir(lab.folder), ['files']);
  const [code] = await once(lab.lab, 'exit');
  assert.equal(code, 0);
  assert.deepEqual(await readdir(lab.folder), []);
  await assert.rejects(fetch(lab.url));
});

test('stopping it removes the files at once', async () => {
  const lab = await open();
  await ready(lab);
  lab.lab.kill('SIGTERM');
  await once(lab.lab, 'exit');
  assert.deepEqual(await readdir(lab.folder), []);
});
