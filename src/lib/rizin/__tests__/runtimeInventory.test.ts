import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { expect, it, vi } from 'vitest';
import { parseManifest, checkSessionExports, hasPlugin, sessionAbi } from '../../../../mcp/src/runtimeManifest';
import { commandMarks, filterInventory, parseInventory, type RuntimeInventory } from '../../../../mcp/src/runtimeInventory';
import { runtimeReport } from '../runtimeAssets';

const digest = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex');
const hash = digest('test');
const databases = ['types/cc-x86-64.sdb', 'types/types-atomic.sdb'];
const asset = { sha256: hash, bytes: 1 };
const manifest = {
  schema: 2, version: '0.9.1', variant: 'stock', source: 'a'.repeat(40), sessionAbi,
  databases, databaseHashes: Object.fromEntries(databases.map((name) => [name, hash])),
  assets: { 'rizin.js': asset, 'rizin.wasm': asset },
  provenance: {
    compiler: { id: 'emscripten', version: '3.1.50' }, meson: '1.7.0', plugins: {},
    inputs: { 'build.sh': hash, 'package_runtime.py': hash, 'patches/rzweb_session_api.c': hash },
    subprojects: { zlib: '1.3.2' },
  },
};
const manifestText = JSON.stringify(manifest);
const build = digest(manifestText);

const plugin = { name: 'one', url: 'https://example.org/one.git', commit: 'b'.repeat(40), license: 'MIT', commands: ['pdd'], settings: {} };
const full = { variant: 'full', plugins: [plugin], provenance: { ...manifest.provenance, plugins: { one: plugin.commit, 'what one needs': 'c'.repeat(40) } } };

it('knows the plugins of a package', () => {
  const parsed = parseManifest(JSON.stringify({ ...manifest, ...full }));
  expect([hasPlugin(parsed, 'one'), hasPlugin(parsed, 'jsdec'), hasPlugin(parseManifest(manifestText), 'one')]).toEqual([true, false, false]);
  expect(hasPlugin({ ...parsed, variant: 'jsdec', plugins: undefined }, 'jsdec')).toBe(true);
});

it('binds v2 declarations to the actual version, export names and byte access', () => {
  const parsed = parseManifest(manifestText);
  const mod = {
    ...Object.fromEntries(sessionAbi.functions.map((key) => ['_' + key, () => 2])),
    cwrap: vi.fn(), HEAPU8: new Uint8Array(),
  };
  checkSessionExports(mod, parsed);
  expect(() => checkSessionExports({ ...mod, _rzweb_cmd_checked: undefined }, parsed)).toThrow('_rzweb_cmd_checked');
  expect(() => checkSessionExports({ ...mod, _rzweb_abi_version: () => 1 }, parsed)).toThrow('ABI');
  expect(() => checkSessionExports({ ...mod, HEAPU8: undefined }, parsed)).toThrow('byte access');
  for (const override of [
    { schema: 1 }, { schema: 3 }, { databaseHashes: {} }, { variant: 'jsdec' }, { variant: 'full' },
    { ...full, plugins: [] }, { ...full, plugins: [{ ...plugin, commit: 'c'.repeat(40) }] },
    { sessionAbi: { ...sessionAbi, sha256: hash } }, { sessionAbi: { ...sessionAbi, functions: [] } },
    { provenance: { ...manifest.provenance, inputs: {} } },
  ]) expect(() => parseManifest(JSON.stringify({ ...manifest, ...override }))).toThrow();
});

const legacy = { version: manifest.version, variant: 'stock' as const, source: manifest.source, assets: manifest.assets };
const legacyId = digest(JSON.stringify(legacy));
const report: RuntimeInventory = {
  schema: 1, version: legacy.version, variant: legacy.variant, source: legacy.source, build: legacyId,
  fixtures: { tiny: hash },
  items: {
    'command/ij': { family: 'command.i', interface: 'session', reason: 'Compared', status: 'verified',
      lastPassingBuild: legacyId, declaration: { summary: 'File metadata' },
      checks: [{ suite: 'matrix', fixture: 'tiny', stage: 'open', status: 'equal' }] },
    'command/il': { family: 'command.i', interface: 'session', reason: 'Catalog only', status: 'unverified' },
  },
  coverage: { 'session/command.i': {
    verified: 1, applicable: 2, unverified: 1, unsupported: 0, regression: 0, partial: 0,
  } },
};

it('checks both pins without fetching a second engine and filters by declaration, status and family', async () => {
  const text = JSON.stringify(report);
  const packed = new Uint8Array(gzipSync(text));
  const request = vi.fn(async (url: RequestInfo | URL) =>
    new Response(String(url).endsWith('manifest.json') ? JSON.stringify(legacy) : packed));
  const data = await runtimeReport('/runtime', legacyId, digest(packed), request);
  expect(data.report).toBe(text);
  expect(request.mock.calls.map(([name]) => name)).toEqual(['/runtime/manifest.json', '/runtime/inventory.bin']);
  expect(data.inventory).toEqual(report);
  expect(filterInventory(report, 'FiLE ij', 'verified', 'session/command.i').map(([id]) => id)).toEqual(['command/ij']);
  expect(filterInventory(report, 'metadata', 'unverified')).toHaveLength(0);
  expect(filterInventory(report, 'ij', undefined, 'cli/tools')).toHaveLength(0);
  await expect(runtimeReport('/runtime', legacyId, hash, request)).rejects.toThrow('The report of the engine does not match');
});

it('marks the commands that are not verified and could run, and nothing else', () => {
  expect(commandMarks({ ...report, items: { ...report.items, 'command/VV': report.items['command/il'], 'setting/asm.bits': { ...report.items['command/il'], family: 'setting' } } }))
    .toEqual([['il', { status: 'unverified', reason: 'Catalog only' }]]);
});

it('takes a test of a client by its name instead of a sample', () => {
  const checked = (checks: object[]) => {
    const changed = structuredClone(report);
    Object.assign(changed.items['command/ij'], { checks });
    return () => parseInventory(JSON.stringify(changed), legacy, legacyId);
  };
  expect(checked([{ suite: 'mcp', assertion: 'a rename is kept', status: 'equal' }])).not.toThrow();
  expect(checked([{ suite: 'mcp', status: 'equal' }])).toThrow('command/ij');
});

it('rejects missing checks, stale results, incorrect coverage and absent fixture records', () => {
  const parse = (value: unknown) => parseInventory(JSON.stringify(value), legacy, legacyId);
  for (const override of [{ build }, { fixtures: {} }, { items: {} }, { coverage: {} }, { variant: 'jsdec' }]) {
    expect(() => parse({ ...report, ...override })).toThrow();
  }
  for (const changes of [{ lastPassingBuild: build }, { checks: [] }, { status: 'unverified' },
    { checks: [{ suite: 'matrix', fixture: 'tiny', status: 'unavailable' }] }]) {
    const changed = structuredClone(report);
    Object.assign(changed.items['command/ij'], changes);
    expect(() => parse(changed)).toThrow();
  }
});
