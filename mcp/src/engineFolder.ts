import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ToolError } from './toolError.js';

export const engineRoot = () => path.join(os.homedir(), '.rzweb', 'engine');

// the engine to run and the digest its manifest must have. npm run engine leaves both.
export function engineFolder(): { dir?: string; pin?: string } {
  const { RZWEB_WASM_DIR: dir, RZWEB_MANIFEST_SHA256: pin } = process.env;
  if (dir) return { dir, pin };
  let text;
  try {
    text = fs.readFileSync(path.join(engineRoot(), 'current.json'), 'utf8');
  } catch {
    return {};
  }
  const manifest: unknown = JSON.parse(text).manifest;
  if (typeof manifest !== 'string' || !/^[0-9a-f]{64}$/.test(manifest)) {
    throw new ToolError('no-runtime', 'The installed engine is not recorded correctly. Run npm run engine again.');
  }
  return { dir: path.join(engineRoot(), manifest.slice(0, 16)), pin: pin || manifest };
}
