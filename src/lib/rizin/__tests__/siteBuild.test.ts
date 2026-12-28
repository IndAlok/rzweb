import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { build, resolveConfig, type Plugin, type Rollup } from 'vite';
import { afterEach, expect, it, vi } from 'vitest';
import config, { contentPolicy, pinEngine } from '../../../../vite.config';

vi.setConfig({ testTimeout: 60000 });

const folders: string[] = [];
async function folder(files: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), 'rzweb-build-'));
  folders.push(root);
  for (const [name, data] of Object.entries(files)) await writeFile(join(root, name), data);
  return root;
}
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const root of folders.splice(0)) await rm(root, { recursive: true });
});

it('keeps the worker of a previewed build away from the dev server', () => {
  expect(config.preview?.port).toBeTruthy();
  expect(config.preview?.port).not.toBe(config.server?.port);
});

it('builds the policy of the guide into the page, with open connections and without what only a header can say', async () => {
  const [, guide] = /^ +Content-Security-Policy: (.+)$/m.exec(await readFile('docs/guide.md', 'utf8'))!;
  expect(guide.replace("connect-src 'self' blob:", 'connect-src http: https: ws: wss: blob: data:').replace("frame-ancestors 'self'; ", '')).toBe(contentPolicy);
  expect(await readFile('public/_headers', 'utf8')).toContain("Content-Security-Policy: frame-ancestors 'self'");
});

const manifest = JSON.stringify({
  version: '0.9.1', variant: 'stock', source: 'a'.repeat(40),
  assets: Object.fromEntries(['rizin.js', 'rizin.wasm'].map(name => [name, { bytes: 1, sha256: 'b'.repeat(64) }])),
});
const digest = createHash('sha256').update(manifest).digest('hex');
const url = 'https://engines.test/engine';
const serve = (body: string, status = 200) => vi.fn(async (target: RequestInfo | URL) =>
  String(target).endsWith('/inventory.bin') ? new Response('', { status: 404 }) : new Response(body, { status }));
const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const reportOf = (raw: string, item: object = { status: 'unverified' }, counts: object = { unverified: 1 }) => JSON.stringify({
  schema: 1, version: '0.9.1', variant: 'stock', source: 'a'.repeat(40), build: sha256(raw), fixtures: {},
  items: { 'command/ij': { family: 'command.i', interface: 'session', reason: 'Compared', ...item } },
  coverage: { 'session/command.i': {
    verified: 0, partial: 0, unverified: 0, unsupported: 0, regression: 0, applicable: 1, ...counts,
  } },
});

it('pins a normal build to the engine that engine.json names', async () => {
  const request = serve(manifest);
  const id = digest.slice(0, 16);
  expect(await pinEngine({}, { url, manifest: digest }, request)).toEqual({
    VITE_WASM_BASE_URL: `${url}/${id}`,
    VITE_RIZIN_MANIFEST_SHA256: digest,
    VITE_RIZIN_INVENTORY_SHA256: '',
    VITE_RIZIN_VERSION: `0.9.1 stock (${id})`,
  });
  expect(await pinEngine({}, { url, manifest: digest, mirror: 'https://second.test/engine' }, request))
    .toMatchObject({ VITE_WASM_BASE_URL: `${url}/${id}`, VITE_WASM_MIRROR_URL: `https://second.test/engine/${id}` });
  const dev = JSON.stringify({ ...JSON.parse(manifest), version: '0.10.0', sourceDate: '2026-12-23' });
  const pinned = createHash('sha256').update(dev).digest('hex');
  expect(await pinEngine({}, { url, manifest: pinned }, serve(dev)))
    .toMatchObject({ VITE_RIZIN_VERSION: `0.10.0 dev 2026-12-23 stock (${pinned.slice(0, 16)})` });
  expect(new Set(request.mock.calls.map(([target]) => target))).toEqual(new Set(['manifest.json', 'inventory.bin'].map(name => `${url}/${id}/${name}`)));
});

it('pins the report beside the engine, says when there is none, and refuses the one of another engine', async () => {
  const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const host = (report: Uint8Array | undefined, status = 200) => vi.fn(async (target: RequestInfo | URL) =>
    String(target).endsWith('/manifest.json') ? new Response(manifest) : new Response(report as BodyInit, { status }));
  const packed = new Uint8Array(gzipSync(reportOf(manifest)));
  expect(await pinEngine({}, { url, manifest: digest }, host(packed))).toMatchObject({ VITE_RIZIN_INVENTORY_SHA256: sha256(packed) });
  expect(said).not.toHaveBeenCalled();
  expect(await pinEngine({}, { url, manifest: digest }, serve(manifest))).toMatchObject({ VITE_RIZIN_INVENTORY_SHA256: '' });
  expect(said.mock.calls.flat().join()).toContain('no comparison with native Rizin');
  await expect(pinEngine({}, { url, manifest: digest }, host(new Uint8Array(gzipSync(reportOf(manifest + ' ')))))).rejects.toThrow('does not identify this runtime');
  await expect(pinEngine({}, { url, manifest: digest }, host(undefined, 503))).rejects.toThrow(/inventory\.bin.*503/);
  said.mockRestore();
});

it('stops a build whose engine is missing, unpublished or different', async () => {
  const request = serve(manifest);
  await expect(pinEngine({}, { url, manifest: '' }, request)).rejects.toThrow(/engine\.json.*RZWEB_UNPINNED_ENGINE=1/);
  await expect(pinEngine({ VITE_WASM_BASE_URL: '/local' }, { url, manifest: digest }, request))
    .rejects.toThrow('VITE_RIZIN_MANIFEST_SHA256');
  expect(request).not.toHaveBeenCalled();
  await expect(pinEngine({}, { url, manifest: digest }, serve('', 404))).rejects.toThrow('404');
  await expect(pinEngine({}, { url, manifest: digest }, serve(manifest + ' '))).rejects.toThrow('engine.json');
  const moved = vi.fn(async (_: RequestInfo | URL, init?: RequestInit) =>
    init?.redirect === 'manual' ? new Response(null, { status: 301 }) : new Response(manifest));
  await expect(pinEngine({}, { url, manifest: digest }, moved)).rejects.toThrow('301');
  const unreachable = vi.fn(async () => { throw new TypeError('fetch failed'); });
  await expect(pinEngine({}, { url, manifest: digest }, unreachable)).rejects.toThrow(/engines\.test.*RZWEB_UNPINNED_ENGINE=1/);
});

it('leaves an explicit pin and the opt-out alone', async () => {
  const request = serve(manifest);
  for (const env of [{ VITE_RIZIN_MANIFEST_SHA256: digest }, { RZWEB_UNPINNED_ENGINE: '1', VITE_WASM_BASE_URL: '/local' }])
    expect(await pinEngine(env, { url, manifest: '' }, request)).toEqual({});
  expect(request).not.toHaveBeenCalled();
});

it('checks the engine of each build', async () => {
  vi.stubEnv('VITE_WASM_BASE_URL', '/local');
  vi.stubEnv('VITE_RIZIN_MANIFEST_SHA256', '');
  vi.stubEnv('RZWEB_UNPINNED_ENGINE', '');
  await expect(resolveConfig({ ...config, configFile: false }, 'build')).rejects.toThrow('VITE_RIZIN_MANIFEST_SHA256');
});

it('writes the same page in whatever order the fonts were ready', () => {
  const plugin = config.plugins!.flat().find(one => one && 'name' in one && one.name === 'preload-fonts') as Plugin;
  const { handler } = plugin.transformIndexHtml as { handler: (html: string, context: object) => unknown };
  const fonts = ['national-park-400-a', 'jetbrains-mono-more-400-b', 'jetbrains-mono-400-c'].map(name => [`assets/${name}.woff2`, {}]);
  const tags = handler('', { bundle: Object.fromEntries(fonts) });
  expect(tags).toHaveLength(3);
  expect(handler('', { bundle: Object.fromEntries(fonts.reverse()) })).toEqual(tags);
});

it('ships the terms of every package that the app and its worker bundle', async () => {
  vi.stubEnv('RZWEB_UNPINNED_ENGINE', '1');
  const root = process.cwd();
  const entry = await folder({
    'main.js': `import { clsx } from '${root}/node_modules/clsx/dist/clsx.mjs';
      export default [clsx('a'), new Worker(new URL('./worker.js', import.meta.url))];`,
    'worker.js': `import { createStore } from '${root}/node_modules/zustand/esm/vanilla.mjs'; postMessage(createStore);`,
  });
  const { output } = await build({
    configFile: false, root: entry, logLevel: 'silent', plugins: config.plugins, worker: config.worker,
    build: { write: false, rollupOptions: { input: join(entry, 'main.js') } },
  }) as Rollup.RollupOutput;
  const text = String((output.find(file => file.fileName === 'licenses.txt') as Rollup.OutputAsset).source);
  const sections = [...text.matchAll(/^(\S+)(?: \S+)?: (\S+)$/gm)].map(([, name]) => name);
  expect(sections).toEqual(expect.arrayContaining(['rzweb', 'clsx', 'zustand', 'tailwindcss', 'coi-serviceworker']));
  expect(sections).not.toContain('react');
  expect(text).toContain(await readFile('node_modules/clsx/license', 'utf8'));
});

it('stops an offline build at an engine without license texts or a report that the app would refuse', async () => {
  const asset = (text: string) => ({ bytes: text.length, sha256: sha256(text) });
  const engine: Record<string, unknown> = {
    version: '0.9.1', variant: 'stock', source: 'a'.repeat(40),
    assets: { 'rizin.js': asset('glue'), 'rizin.wasm': asset('engine') },
  };
  const pkg = await folder({ 'rizin.js': 'glue', 'rizin.wasm': 'engine', 'LICENSES.txt': 'terms', 'manifest.json': JSON.stringify(engine) });
  const stop = async (env: Record<string, string> = {}) => {
    const run = promisify(execFile)('node', ['scripts/build-offline.mjs'], {
      env: { ...process.env, RZWEB_INVENTORY: '', RZWEB_WASM_DIR: pkg, RZWEB_DIST: join(pkg, 'dist'), ...env }, timeout: 20000,
    });
    return run.then(() => 'built', ({ stderr }) => String(stderr));
  };
  expect(await stop()).toContain('LICENSES.txt');
  const raw = JSON.stringify({ ...engine, licenses: asset('terms') });
  await writeFile(join(pkg, 'manifest.json'), raw);
  const report = (item: object, counts: object) => writeFile(join(pkg, 'report.json'), reportOf(raw, item, counts));
  const inventory = { RZWEB_INVENTORY: join(pkg, 'report.json') };
  await report({ status: 'unverified' }, { unverified: 501 });
  expect(await stop(inventory)).toContain('Coverage mismatch for session/command.i');
  await report({ status: 'regression' }, { regression: 1 });
  expect(await stop(inventory)).toContain('unresolved regressions');
  await writeFile(join(pkg, 'inventory.bin'), gzipSync(reportOf(raw + ' ')));
  expect(await stop()).toContain('does not identify this runtime');
}, 60000);
