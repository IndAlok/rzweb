import 'fake-indexeddb/auto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { RizinModule } from '../RizinLoader';
import { RizinSession } from '../rizinSession';
import { runtimeKey } from '../../../../mcp/src/stages';
import { hasPatch, parseManifest } from '../../../../mcp/src/runtimeManifest';

export const runtime = process.env.RZWEB_WASM_DIR;
export const older = process.env.RZWEB_OLDER_WASM_DIR;
export const native = process.env.RZWEB_NATIVE;
export const fixtures = process.env.RZWEB_FIXTURES;
export const containers = process.env.RZWEB_CONTAINERS;

const described = runtime && existsSync(resolve(runtime, 'manifest.json')) ? parseManifest(readFileSync(resolve(runtime, 'manifest.json'), 'utf8')) : undefined;
export const later = Boolean(described && !described.version.startsWith('0.9.'));
// the rizin revision behind the written lists. newer ones may add entries.
export const grown = Boolean(described && described.source !== '821186b09984672b78a4c1c16eda7077e670b7c9');

// the first load compiles a 50 mb module.
vi.setConfig({ testTimeout: 300_000 });

export const withEngine = it.skipIf(!runtime || !fixtures);
export const fixture = (name: string) => Uint8Array.from(readFileSync(resolve(fixtures!, name)));

export async function startSession(folder = runtime!, fresh = false) {
  // the engine keeps the load-time console for errors, which the page hands to sessions.
  const { error } = console;
  console.error = (text: string) => mod._printErrHandler?.(text);
  // process error listeners would keep an engine alive for ever in node.
  const events = ['uncaughtException', 'unhandledRejection'], before = events.map(event => process.listeners(event as 'uncaughtException'));
  const load = createRequire(import.meta.url);
  if (fresh) delete load.cache[load.resolve(resolve(folder, 'rizin.js'))];
  const mod = load(resolve(folder, 'rizin.js')) as RizinModule & { calledRun?: boolean };
  console.error = error;
  events.forEach((event, at) => process.listeners(event as 'uncaughtException').filter(own => !before[at].includes(own)).forEach(own => process.removeListener(event, own)));
  if (!mod.calledRun) await new Promise<void>(done => { mod.onRuntimeInitialized = done; });
  const description = resolve(folder, 'manifest.json');
  if (!existsSync(description)) return new RizinSession(mod, () => {});
  const manifest = parseManifest(readFileSync(description, 'utf8'));
  mod.manifest = manifest;
  mod.runtimeKey = runtimeKey(manifest);
  mod.profile = { version: manifest.version, variant: manifest.variant, build: '' };
  mod.hasHeaderImport = hasPatch(manifest, 'header-status');
  mod.databases = manifest.databases;
  mod.profile = { version: manifest.version, variant: manifest.variant, build: '' };
  return new RizinSession(mod, () => {});
}

export const downloaded = async (session: RizinSession) =>
  new Uint8Array(await (await session.exportBinary()).data.arrayBuffer());

export const parity = it.skipIf(!runtime || !native || !fixtures);

// maps of objects with relocations native only lists or omits, applied to the named sections.
export function written<Row extends { name: string }>(maps: Row[], sections: string[], own: Partial<Row> = {}) {
  return maps.map(map => sections.includes(map.name.replace('fmap.', '')) ? { ...map, ...own, name: map.name.replace('fmap.', 'vmap.') } : map);
}

export const unless = (reason: string | false, run = withEngine) => reason
  ? (...[title]: Parameters<typeof withEngine>) => it(title, ({ skip }) => skip(reason)) : run;
export const withSample = (name: string, run = withEngine) =>
  unless(Boolean(fixtures) && !existsSync(resolve(fixtures!, name)) && `the samples have no ${name}`, run);

// the official release must be the same revision.
export function reference(file: string, reports: string[], extra: string[] = []) {
  const manifest = parseManifest(readFileSync(resolve(runtime!, 'manifest.json'), 'utf8'));
  const version = execFileSync(native!, ['-v'], { encoding: 'utf8' });
  expect(version).toContain('commit: ' + manifest.source);
  expect(version).toContain('rizin ' + manifest.version + ' ');
  const marker = '__rzweb_reference__';
  const args = reports.flatMap((report) => ['-c', 'echo ' + marker, '-c', report]);
  const output = execFileSync(
    native!,
    ['-N', '-qq', '-e', 'io.cache=false', '-e', 'scr.color=0', ...extra, ...args, file],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 240_000, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const lines = output
    .split(marker)
    .slice(1)
    .map((line) => line.trim());
  expect(lines).toHaveLength(reports.length);
  return lines;
}
