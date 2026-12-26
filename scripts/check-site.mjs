// asks a published site for its files, its headers and its engine, and names what a visitor would not get.
// node scripts/check-site.mjs <address> [folder of the build that was published]
// RZWEB_SITE=<address> npm run test:offline opens the same site in a browser and analyzes a sample there.
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const digest = data => createHash('sha256').update(data).digest('hex');
const isolation = { 'cross-origin-opener-policy': ['same-origin'], 'cross-origin-embedder-policy': ['require-corp', 'credentialless'] };
const guards = { 'content-security-policy': "frame-ancestors 'self'", 'x-content-type-options': 'nosniff' };
const types = { js: /^(text|application)\/javascript\b/, css: /^text\/css\b/, html: /^text\/html\b/ };

export async function checkSite(address, folder) {
  const site = new URL(address.endsWith('/') ? address : address + '/');
  const wrong = [];
  const note = (what, problem) => { wrong.push(`${what}: ${problem}`); };
  const ask = async where => {
    // a copy on the way would hide what the host has now.
    const response = await fetch(where, { cache: 'no-store', signal: AbortSignal.timeout(120000) });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return { response, data: Buffer.from(await response.arrayBuffer()) };
  };
  const get = async (where, expected) => {
    try {
      const { response, data } = await ask(where);
      if (expected && digest(data) !== expected) note(where, 'other bytes than in the build');
      const type = types[/\.(\w+)$/.exec(new URL(where).pathname)?.[1]];
      if (type && !type.test(response.headers.get('content-type'))) note(where, 'sent as ' + response.headers.get('content-type'));
      return { response, data, text: data.toString() };
    } catch (error) {
      note(where, error.cause?.code ?? error.message);
    }
  };
  const isolated = ({ response }) => {
    for (const [name, values] of Object.entries(isolation))
      if (!values.includes(response.headers.get(name))) note(response.url, `needs the header ${name}: ${values[0]}`);
  };

  const index = await get(site.href);
  if (!index) return { wrong, files: 0 };
  isolated(index);
  for (const [name, value] of Object.entries(guards))
    if (!index.response.headers.get(name)?.includes(value.split(' ')[0])) note(site.href, `needs the header ${name}: ${value}`);
  const deep = await get(new URL('analyze', site).href);
  if (deep && deep.text !== index.text) note(deep.response.url, 'is not answered with index.html');

  // what has to be there: the files of the build, or those that the site lists itself.
  const expected = new Map();
  if (folder) {
    if (digest(await readFile(join(folder, 'index.html'))) !== digest(index.data)) note(site.href, 'other bytes than in the build');
    for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
      const path = join(entry.parentPath ?? entry.path, entry.name);
      const name = path.slice(join(folder, '/').length).replaceAll('\\', '/');
      if (entry.isDirectory() || /^(_\w+|index\.html)$|\.map$/.test(name)) continue;
      expected.set(new URL(name, site).href, digest(await readFile(path)));
    }
  } else {
    for (const [, name] of index.text.matchAll(/<(?:script|link)[^>]* (?:src|href)="([^"]+)"/g)) expected.set(new URL(name, site).href, undefined);
    expected.set(new URL('licenses.txt', site).href, undefined);
  }
  const offline = index.text.includes('register-offline.js') && await get(new URL('offline.js', site).href);
  if (offline) {
    const listed = /^const resources = (.*);$/m.exec(offline.text);
    if (!listed) note(offline.response.url, 'lists no files');
    else for (const [path, hash] of Object.entries(JSON.parse(listed[1]))) {
      const where = path === site.pathname + 'index.html' ? site.href : new URL(path, site).href;
      if (where === site.href && digest(index.data) !== hash) note(where, 'other bytes than the offline copy expects');
      if (where !== site.href && !expected.get(where)) expected.set(where, hash);
    }
  }
  const scripts = [];
  let manifestAt;
  for (const [where, hash] of expected) {
    const file = await get(where, hash);
    if (!file) continue;
    if (/\/assets\/[^/]+\.js$/.test(where)) scripts.push(file.text);
    // browsers want the header on the file of a worker too.
    if (/\/assets\/rizin\.worker-/.test(where)) isolated(file);
    if (/licenses\.txt$/i.test(where) && /^\s*(<|$)/.test(file.text)) note(where, 'holds no license texts');
    if (/\/runtime\/\w+\/manifest\.json$/.test(where)) manifestAt = where;
  }

  // a site without an engine of its own uses the one that engine.json names.
  if (!manifestAt) {
    const pin = JSON.parse(await readFile(new URL('../engine.json', import.meta.url)));
    if (!pin.manifest) note('engine.json', 'names no engine, so the one of this site cannot be checked');
    else {
      const id = pin.manifest.slice(0, 16);
      if (folder && !scripts.some(text => text.includes(pin.manifest))) note(site.href, `was not built with the engine ${id} of engine.json`);
      for (const place of [pin.url, pin.mirror].filter(Boolean)) await engine(`${place}/${id}/manifest.json`, pin.manifest, true);
    }
  } else await engine(manifestAt);

  async function engine(where, expected, foreign) {
    const found = await get(where, expected);
    if (!found) return;
    if (foreign && !['*', site.origin].includes(found.response.headers.get('access-control-allow-origin')))
      note(where, 'may not be read by another site, it needs the header access-control-allow-origin');
    const { assets, licenses, later = {} } = JSON.parse(found.text);
    // an app loads these two, the command line tools lie beside them on a host of their own.
    const named = foreign ? Object.entries(assets) : ['rizin.js', 'rizin.wasm'].map(name => [name, assets[name]]);
    for (const [name, asset] of [...named, ['LICENSES.txt', licenses]]) await get(new URL(name, where).href, asset.sha256);
    for (const { sha256 } of Object.values(later)) await get(new URL('../data/' + sha256, where).href, sha256);
  }
  return { wrong: [...new Set(wrong)], files: expected.size };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [address, folder] = process.argv.slice(2);
  if (!address) throw new Error('Give the address of the site: node scripts/check-site.mjs https://example.org/');
  const { wrong, files } = await checkSite(address, folder);
  console.log(wrong.length ? wrong.join('\n') : `${address} is complete: ${files} files, both licenses, its engine and its headers`);
  process.exitCode = wrong.length ? 1 : 0;
}
