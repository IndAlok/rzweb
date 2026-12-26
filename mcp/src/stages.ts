import { statements, writesBytes } from './command.js';
import { optionsInRizin, type OpenedWith } from './startOptions.js';
import type { RawTarget } from './target.js';
import type { RuntimeManifest } from './runtimeManifest.js';

export const stages = ['aa', 'aaa', 'aaaa'] as const;

export function analysisStages(depth: number, completed = 0) {
  if (!Number.isInteger(depth) || depth < 1 || depth > stages.length)
    throw new Error('Invalid analysis depth.');
  return stages.slice(completed, depth);
}

// the depth after commands that ended without an error. a stage counts only when it follows the one before,
// and changed bytes make it outdated. signatures only add names, so a stage is complete without them.
export function depthAfter(depth: number, source: string, log: string) {
  if (/^(?:ERROR|FATAL):(?! (?:sigdb\/|FLIRT: ))/im.test(log)) return depth;
  for (const command of statements(source)) {
    if (command === stages[depth]) depth++;
    else if (writesBytes(command)) depth = 0;
  }
  return depth;
}

export function runtimeKey(manifest: RuntimeManifest) {
  return manifest.assets['rizin.js'].sha256 + ':' + manifest.assets['rizin.wasm'].sha256;
}

// bytes and analysis belong to one revision. its marker only counts with the same engine, reading and base.
export async function analysisKey(runtime: string | undefined, target?: RawTarget, loadBase?: string, options?: OpenedWith) {
  if (!runtime) return undefined;
  const profile = target
    ? [
        target.arch,
        target.bits,
        target.bigEndian,
        target.base,
        target.regions?.map((r) => [r.offset, r.address, r.size]),
        ...(target.cpu ? [target.cpu] : []),
      ]
    : null;
  // the empty list was once for options, and saved projects have it in their keys.
  const input = JSON.stringify([stages, runtime, profile, [], ...(loadBase || options ? [loadBase] : []), ...(options ? [optionsInRizin(options), options.before?.map(({ text }) => text)] : [])]);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function reusableDepth(
  key: string | undefined,
  revision?: { analysisKey?: string; achievedDepth?: number },
) {
  const depth = revision?.achievedDepth;
  return key &&
    key === revision?.analysisKey &&
    depth &&
    Number.isInteger(depth) &&
    depth > 0 &&
    depth <= stages.length
    ? depth
    : 0;
}
