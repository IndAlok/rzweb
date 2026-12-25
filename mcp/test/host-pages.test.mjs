// the pages of the hosted server in a real browser. RZWEB_BROWSER names its kind, RZWEB_BROWSER_BIN the program.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { connect, startHost } from './host.mjs';

const { RZWEB_WASM_DIR, RZWEB_BROWSER: kind = 'chromium', RZWEB_BROWSER_BIN: program } = process.env;
const skip = !RZWEB_WASM_DIR || !program;

// the server behind a small one that adds the driver to each page, and a browser that has it open.
async function openBrowser(t, config) {
  let host;
  const commands = [];
  let waiting = [];
  const give = () => { if (commands.length && waiting.length) waiting.pop().end(JSON.stringify(commands.shift())); };
  const results = new Map();
  const visits = [];
  const driver = await readFile(new URL('./page-driver.js', import.meta.url), 'utf8');
  // only the newest page gets a command, the one before it is still there for a moment.
  let newest = 0;
  const tag = () => {
    waiting = [];
    return `<script type="module" src="/suite/driver.js?page=${++newest}"></script>`;
  };
  const front = createServer((req, res) => {
    const { pathname, search } = new URL(req.url, 'http://x');
    const html = body => res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>suite</title>' + body + tag());
    if (pathname === '/suite/driver.js') return res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' }).end(driver);
    if (pathname === '/suite/start') return html('<p>ready</p>');
    if (pathname === '/suite/callback') {
      visits.push(new URL(req.url, front.address));
      return html('<p>back in the app</p>');
    }
    if (pathname === '/suite/next') {
      // a page that is left takes its question with it.
      res.on('close', () => { waiting = waiting.filter(row => row !== res); });
      if (search !== '?page=' + newest) return;
      waiting.push(res);
      return give();
    }
    if (pathname === '/suite/result') {
      let text = '';
      req.on('data', part => { text += part; }).on('end', () => {
        const answer = JSON.parse(text);
        results.get(answer.number)?.(answer);
        res.end();
      });
      return;
    }
    const through = request(host.url + req.url, { method: req.method, headers: req.headers }, answer => {
      if (!(answer.headers['content-type'] ?? '').startsWith('text/html')) {
        res.writeHead(answer.statusCode, answer.headers);
        return answer.pipe(res);
      }
      let page = '';
      answer.on('data', part => { page += part; }).on('end', () => {
        const { 'content-length': _, 'transfer-encoding': __, ...headers } = answer.headers;
        res.writeHead(answer.statusCode, headers).end(page.replace('</html>', tag() + '</html>'));
      });
    });
    through.on('error', () => res.destroy());
    req.on('close', () => { if (!req.complete) through.destroy(); });
    req.pipe(through);
  });
  front.listen(0, '127.0.0.1');
  await once(front, 'listening');
  front.address = 'http://localhost:' + front.address().port;
  host = await startHost(t, { address: front.address, ...config });
  const profile = await mkdtemp(join(tmpdir(), 'rzweb-browser-'));
  const args = {
    firefox: ['--headless', '--no-remote', '--profile', profile], webkit: [],
    // as narrow as a phone at 200 %.
    chromium: ['--headless', '--no-first-run', '--window-size=195,640', '--user-data-dir=' + profile],
  }[kind];
  const browser = spawn(program, [...args, front.address + '/suite/start'], {
    // webkit has no option for its profile on many systems.
    stdio: 'ignore', env: { ...process.env, XDG_DATA_HOME: profile, XDG_CACHE_HOME: profile, XDG_CONFIG_HOME: profile },
  });
  const gone = once(browser, 'exit');
  t.after(async () => {
    browser.kill();
    const timer = setTimeout(() => browser.kill('SIGKILL'), 5000);
    await gone;
    clearTimeout(timer);
    front.closeAllConnections();
    front.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  });
  let last = 0;
  async function run(url, step, args = {}) {
    const number = ++last;
    const answered = new Promise(resolve => results.set(number, resolve));
    commands.push({ number, url, step, args });
    give();
    const { value, error, problems } = await Promise.race([answered, gone.then(() => ({ error: 'the browser ended', problems: [] }))]);
    assert.deepEqual({ error, problems }, { error: undefined, problems: [] });
    return value;
  }
  async function visited() {
    for (const end = Date.now() + 60_000; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 20))) if (visits.length) return visits.shift().searchParams;
    throw new Error('the browser did not come back to the app');
  }
  return { host, run, visited, address: front.address };
}

test('a visitor connects an app, sends files and deletes everything', { skip, timeout: 600_000 }, async t => {
  const { host, run, visited, address } = await openBrowser(t, { limits: { file_mb: 2 } });
  const back = address + '/suite/callback';
  const post = async (path, body) => (await fetch(host.url + path, { method: 'POST', body: body instanceof URLSearchParams ? body : JSON.stringify(body) })).json();
  const { client_id } = await post('/oauth/register', { client_name: 'Editor <i>1</i>', redirect_uris: [back] });
  const verifier = randomBytes(32).toString('base64url');
  const page = address + '/oauth/authorize?' + new URLSearchParams({
    response_type: 'code', client_id, redirect_uri: back, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state: 's', scope: 'read write',
  });
  const redeem = async () => {
    const answer = await visited();
    assert.equal(answer.get('state'), 's');
    return post('/oauth/token', new URLSearchParams({ grant_type: 'authorization_code', client_id, code: answer.get('code'), code_verifier: verifier, redirect_uri: back }));
  };

  const { key, ...facts } = await run(page, 'newKey');
  assert.deepEqual(facts, { app: 'Editor <i>1</i>', site: address.slice('http://'.length), local: true, ticked: [false, false] });
  assert.equal((await redeem()).scope, 'read');
  await run(page, 'signIn', { key, boxes: ['Change projects', 'Run Rizin commands'] });
  const { access_token } = await redeem();
  await run(page, 'signIn', { cancel: true });
  assert.equal((await visited()).get('error'), 'access_denied');

  const { call } = await connect(t, host, { key, token: access_token });
  const link = async who => (await who('file_upload_link')).link;
  // this browser signed in, so it is known.
  const sent = await run(await link(call), 'upload', { files: [['first.bin', 1_500_000]], large: ['large.bin', 2 ** 21 + 1], slow: true });
  assert.equal(sent.asked, false);
  // a screen reader hears the start, each quarter and the end. the number beside the button follows every step.
  const [counter, ...heard] = sent.heard;
  assert.equal(counter, '1.4 MiB of 1.4 MiB');
  assert.deepEqual(heard, ['Sending first.bin, 1.4 MiB.', '25 % sent.', '50 % sent.', '75 % sent.', sent.text]);
  assert.match(sent.text, /^first\.bin is there, 1\.4 MiB\./);
  const other = await connect(t, host);
  const second = await run(await link(other.call), 'upload', { wrong: key, key: other.key, files: [['of the other.bin', 5]] });
  assert.equal(second.asked, true);
  assert.deepEqual((await other.call('file_list')).files.map(({ name }) => name), ['of the other.bin']);

  const long = 'two & ' + 'more_'.repeat(25);
  const { before, after, broken, wide } = await run(address + '/account', 'account', { key, files: [['one', 3000], [long, 10]] });
  assert.deepEqual([before.files, before.apps], [['first.bin'], ['Editor <i>1</i>', 'Editor <i>1</i>']]);
  assert.deepEqual([after.files.sort(), after.apps], [['first.bin', long], ['Editor <i>1</i>']]);
  assert.match(before.room, /of 256 MiB used\. Everything is deleted on /);
  assert.deepEqual({ broken, wide }, { broken: 0, wide: 0 });
  const mine = await connect(t, host, { key });
  const state = await (await fetch(host.url + '/account', { headers: { authorization: 'Bearer ' + key } })).json();
  assert.deepEqual([state.write, state.commands, state.apps.length], [true, false, 1]);
  assert.deepEqual(await run(address + '/account', 'everything', { key }), { account: false, form: true, question: false });
  assert.deepEqual((await mine.call('file_list')).files, []);
});

test('an app whose description cannot be read is not connected', { skip, timeout: 300_000 }, async t => {
  const { run, address } = await openBrowser(t, { client_documents: true });
  const page = address + '/oauth/authorize?' + new URLSearchParams({ response_type: 'code', client_id: 'https://localhost:1/client.json', redirect_uri: 'http://localhost/callback', code_challenge: 'A'.repeat(43), code_challenge_method: 'S256' });
  const { text, connect: shown } = await run(page, 'unreadable');
  assert.match(text, /Connect it with the key in a header/);
  assert.equal(shown, false);
});
