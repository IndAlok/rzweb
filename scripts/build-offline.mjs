import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { build, runnerImport } from 'vite';
import { checkSyntax } from './check-syntax.mjs';

// importing through vite would otherwise leave it at development for the build below.
process.env.NODE_ENV ??= 'production';
const fromApp = async name => (await runnerImport(resolve('mcp/src', name))).module;
const { laterFolder, parseManifest, versionText } = await fromApp('runtimeManifest.ts');
const { inventoryFile, inventoryText, parseInventory } = await fromApp('runtimeInventory.ts');

const { base } = parseArgs({ options: { base: { type: 'string', default: '/' } } }).values;
if (!/^\/([\w.~-]+\/)*$/.test(base)) throw new Error('Give --base as a path that begins and ends with a slash, like /tools/rzweb/.');
const root = process.env.RZWEB_WASM_DIR;
if (!root) throw new Error('Set RZWEB_WASM_DIR to a packaged rzwasi distribution.');
const dist = resolve(process.env.RZWEB_DIST ?? 'dist');
const manifestBytes = await readFile(resolve(root, 'manifest.json'));
const manifest = parseManifest(manifestBytes.toString());
if (!manifest.licenses) {
  throw new Error('This engine package has no LICENSES.txt. Package it again with the current package_runtime.py.');
}
const buildId = createHash('sha256').update(manifestBytes).digest('hex');
const assets = new Map();
const more = { 'LICENSES.txt': manifest.licenses, ...manifest.kit && { 'plugin-kit.zip': manifest.kit } };
for (const file of ['rizin.js', 'rizin.wasm', ...Object.keys(more)]) {
  const data = await readFile(resolve(root, file));
  const expected = manifest.assets[file] ?? more[file];
  if (data.length !== expected.bytes || createHash('sha256').update(data).digest('hex') !== expected.sha256) {
    throw new Error(`Runtime does not match the manifest: ${file}`);
  }
  assets.set(file, data);
}

process.env.VITE_RIZIN_MANIFEST_SHA256 = buildId;
process.env.VITE_RIZIN_INVENTORY_SHA256 = '';
// a comparison run knows the tools and views of the app too, the report of the package only the engine.
const given = process.env.RZWEB_INVENTORY;
const found = await readFile(given || resolve(root, inventoryFile)).catch(error => {
  if (given || error.code !== 'ENOENT') throw error;
});
if (found) {
  const text = inventoryText(found);
  const report = parseInventory(text, manifest, buildId);
  if (Object.values(report.items).some(row => row.status === 'regression')) {
    throw new Error('The native report contains unresolved regressions.');
  }
  const packed = given ? gzipSync(text, { level: 9 }) : found;
  assets.set(inventoryFile, packed);
  process.env.VITE_RIZIN_INVENTORY_SHA256 = createHash('sha256').update(packed).digest('hex');
} else console.log(`${root} has no ${inventoryFile}, so the app shows no comparison with native Rizin.`);
// manifest and report are part of the address, so two cached versions cannot mean different files by one.
const id = createHash('sha256')
  .update(buildId)
  .update(process.env.VITE_RIZIN_INVENTORY_SHA256)
  .digest('hex').slice(0, 16);
const directory = `runtime/${id}`;
process.env.VITE_WASM_BASE_URL = base + directory;
process.env.VITE_RIZIN_VERSION = `${versionText(manifest)} (${id})`;
process.env.VITE_RZWEB_OFFLINE = '1';
process.env.VITE_ONLINE_SERVER_URL ??= '';
// the package leaves source maps out.
await build({ base, build: { outDir: dist, emptyOutDir: true, sourcemap: false } });
await mkdir(resolve(dist, directory), { recursive: true });
for (const [file, data] of assets) await writeFile(resolve(dist, directory, file), data);
await writeFile(resolve(dist, directory, 'manifest.json'), manifestBytes);
await mkdir(resolve(dist, 'runtime', laterFolder));
for (const [name, { sha256 }] of Object.entries(manifest.later ?? {})) {
  const data = await readFile(resolve(root, laterFolder, sha256));
  if (createHash('sha256').update(data).digest('hex') !== sha256) throw new Error(`Signatures do not match the manifest: ${name}`);
  await writeFile(resolve(dist, 'runtime', laterFolder, sha256), data);
}
await writeFile(resolve(dist, 'VERSION'), process.env.VITE_RIZIN_VERSION);

// a single worker owns this folder. the host sends COOP and COEP.
const html = await readFile(resolve(dist, 'index.html'), 'utf8');
const hosted = /<script src="[^"]*coi-serviceworker\.min\.js"><\/script>/;
if (!hosted.test(html)) throw new Error('index.html no longer starts coi-serviceworker.min.js, whose place register-offline.js takes.');
await writeFile(resolve(dist, 'index.html'), html.replace(hosted, `<script defer src="${base}register-offline.js"></script>`));
const installed = JSON.parse(await readFile(resolve(dist, 'manifest.webmanifest'), 'utf8'));
await writeFile(resolve(dist, 'manifest.webmanifest'), JSON.stringify({ ...installed, name: 'RzWeb Offline' }));
for (const name of ['register-offline.js', 'offline-recovery.html', 'offline-recovery.js']) {
  await writeFile(resolve(dist, name), await readFile(resolve('scripts', name)));
}
const resources = {};
let bytes = 0;
for (const name of (await readdir(dist, { recursive: true })).sort()) {
  const path = name.replaceAll('\\', '/');
  if (!/^(assets\/|runtime\/|index\.html$|VERSION$|licenses\.txt$|manifest\.webmanifest$|register-offline\.js$|offline-recovery\.(html|js)$|signed-in\.(html|js)$|rizin-logo\.svg$|mark\.svg$|icon-\d+\.png$|(theme|start)\.js$)/.test(path)
      || path.endsWith('.map') || path === directory || path.startsWith(`runtime/${laterFolder}`)) continue;
  const data = await readFile(resolve(dist, name));
  resources[base + path] = createHash('sha256').update(data).digest('hex');
  bytes += data.length;
}
const worker = `const releaseBytes = ${bytes};\n${await readFile('public/share.js', 'utf8')}\n${await readFile('scripts/offline-worker.js', 'utf8')}`;
const release = createHash('sha256').update(JSON.stringify(resources)).update(worker).digest('hex');
await writeFile(resolve(dist, 'offline.js'), `const release = "rzweb-offline-${release}${base === '/' ? '' : base}";
const resources = ${JSON.stringify(resources)};
${worker}`);
await checkSyntax(dist, /^(?!assets\/).*\.(js|html)$/);
