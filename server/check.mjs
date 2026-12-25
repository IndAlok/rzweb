// asks the web server of this machine for everything that the online server offers, the way a visitor would.
// usage: node check.mjs <host name> <certificate option of install.sh> [seconds that a start may take].
// prints what is wrong, and nothing else.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const [name, certificate, patience = 0] = process.argv.slice(2);
const end = Date.now() + patience * 1000;
const wrong = [];

function ask(module, path, { headers, ...options } = {}) {
  return new Promise((resolve, reject) => {
    const request = module.get({
      host: '127.0.0.1', path, servername: name, headers: { host: name, ...headers }, rejectUnauthorized: false, agent: false, timeout: 20000, ...options,
    }, async response => {
      const chunks = [];
      const { authorized, authorizationError } = response.socket;
      const peer = response.socket.getPeerCertificate?.();
      try {
        for await (const chunk of response) chunks.push(chunk);
      } catch (error) {
        return reject(error);
      }
      resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks), authorized, authorizationError, peer });
    });
    request.on('timeout', () => request.destroy(new Error('no answer within 20 s'))).on('error', reject);
  });
}

async function check(what, run) {
  for (;;) {
    const message = await run().catch(error => error.message);
    if (!message) return;
    if (Date.now() >= end) return wrong.push(`${what}: ${message}`);
    await pause(1000);
  }
}
const refused = async promise => promise.then(({ status }) => `answered with ${status}`, () => undefined);

await check('port 80', async () => {
  const { status, headers } = await ask(http, '/x?y');
  if (status !== 301 || headers.location !== `https://${name}/x?y`) return `it should lead to https, but it answers ${status} ${headers.location ?? ''}`;
});
await check('port 80 for the certificate', async () => {
  const folder = '/var/lib/rzweb-acme/.well-known/acme-challenge/', token = randomBytes(16).toString('hex');
  await mkdir(folder, { recursive: true });
  await writeFile(folder + token, token);
  try {
    const { status, body } = await ask(http, '/.well-known/acme-challenge/' + token);
    if (status !== 200 || body.toString() !== token) return `the question of the authority gets ${status}, so there will be no certificate`;
  } finally {
    await rm(folder + token);
  }
});
await check('other names on port 80', () => refused(ask(http, '/', { headers: { host: 'example.org' } })));
await check('other names on port 443', () => refused(ask(https, '/', { servername: 'example.org' })));
await check('port 443', async () => {
  const { authorized, authorizationError, peer } = await ask(https, '/lab/');
  const days = Math.floor((new Date(peer.valid_to) - Date.now()) / 86400e3);
  if (days < 14) return `the certificate ends in ${days} days. journalctl -u certbot says why it was not renewed`;
  if (certificate === 'letsencrypt' && !authorized) return `the certificate is not trusted (${authorizationError?.code ?? authorizationError})`;
});
await check('the online server', async () => {
  const { status, body, headers } = await ask(https, '/health');
  const installed = existsSync(fileURLToPath(new URL('../mcp/dist/host/index.js', import.meta.url)));
  if (installed ? status !== 200 : status !== 503 || headers['access-control-allow-origin'] !== '*') {
    return `/health answers ${status} ${body.toString().slice(0, 300)}. journalctl -u rzweb -n 50 says more`;
  }
});
await check('the lab', async () => {
  const { status } = await ask(https, '/lab/nobody');
  if (status !== 404) return `an address that nobody has gets ${status}`;
});
await check('the engine files', async () => {
  const root = '/var/lib/rzweb-mirror/plain/engine/';
  const ids = await Promise.all((await readdir(root).catch(() => [])).map(async id => ({ id, at: (await stat(root + id)).mtimeMs })));
  const newest = ids.sort((a, b) => b.at - a.at)[0]?.id;
  if (!newest) return;
  const plain = await ask(https, `/engine/${newest}/manifest.json`);
  const { assets } = JSON.parse(plain.body);
  const unpack = { gzip: zlib.gunzipSync, br: zlib.brotliDecompressSync, zstd: zlib.zstdDecompressSync };
  for (const [encoding, run] of Object.entries(unpack)) {
    for (const file of ['rizin.js', 'rizin.wasm']) {
      const { status, headers, body } = await ask(https, `/engine/${newest}/${file}`, { headers: { 'accept-encoding': encoding } });
      if (status !== 200 || headers['content-encoding'] !== encoding) return `${file} with ${encoding} gets ${status} ${headers['content-encoding']}`;
      if (createHash('sha256').update(run(body)).digest('hex') !== assets[file].sha256) return `${file} with ${encoding} is damaged`;
      if (headers['access-control-allow-origin'] !== '*') return 'pages of other addresses can not read them';
    }
  }
});

if (wrong.length) {
  console.log(wrong.join('\n'));
  process.exitCode = 1;
}
