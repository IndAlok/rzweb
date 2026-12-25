export const runtimeFiles = ['rizin.js', 'rizin.wasm'] as const;
export type RuntimeFile = (typeof runtimeFiles)[number];
interface Asset {
  bytes: number;
  sha256: string;
}
// The digest covers parameter and result types as well as exported names.
// Older distributions have no session declaration and use the legacy checks.
export const sessionAbi = {
  version: 2,
  sha256: '1957551d8ebde3224c8ccf0d8c3df727b6063cd462afccf9474e388f06fd2625',
  functions: [
    'rzweb_abi_version',
    'rzweb_apply_project',
    'rzweb_autocomplete',
    'rzweb_close_session',
    'rzweb_cmd',
    'rzweb_cmd_checked',
    'rzweb_commit_changes',
    'rzweb_create_session',
    'rzweb_file_changed',
    'rzweb_get_command_catalog',
    'rzweb_get_command_status',
    'rzweb_get_file_size',
    'rzweb_get_file_size64',
    'rzweb_get_last_error',
    'rzweb_get_output_size',
    'rzweb_get_seek',
    'rzweb_load_project',
    'rzweb_map_raw',
    'rzweb_map_raw64',
    'rzweb_open_file',
    'rzweb_open_raw',
    'rzweb_open_raw64',
    'rzweb_query',
    'rzweb_save_project',
    'rzweb_set_write_mode',
  ],
} as const;

export interface RuntimeProvenance {
  compiler: { id: 'emscripten'; version: string };
  meson: string;
  inputs: Record<string, string>;
  subprojects: Record<string, string>;
  plugins: Record<string, string>;
}

export interface RuntimeManifest {
  schema?: 1 | 2;
  databases?: string[];
  databaseHashes?: Record<string, string>;
  sessionAbi?: { version: number; sha256: string; functions: string[] };
  provenance?: RuntimeProvenance;
  version: string;
  source: string;
  // only of a state between two releases.
  sourceDate?: string;
  variant: 'stock' | 'jsdec';
  assets: Record<RuntimeFile, Asset>;
}

function dictionary(value: unknown, pattern: RegExp): value is Record<string, string> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.values(value).every((v) => typeof v === 'string' && pattern.test(v));
}

function matches(value: unknown, expected: readonly string[]) {
  return Array.isArray(value) && value.length === expected.length && expected.every((v, i) => v === value[i]);
}

function checkProvenance(manifest: RuntimeManifest) {
  const { schema, provenance, databaseHashes, databases, sessionAbi: abi } = manifest;
  if ((schema === undefined || schema === 1) && !abi && !provenance && !databaseHashes) return;
  if (schema !== 2) throw new Error('Unsupported Rizin manifest schema.');
  if (abi?.version !== sessionAbi.version || abi.sha256 !== sessionAbi.sha256 || !matches(abi.functions, sessionAbi.functions)) {
    throw new Error('Incompatible Rizin session ABI.');
  }
  const hash = /^[a-f0-9]{64}$/;
  const plugins = manifest.variant === 'jsdec' ? ['jsdec', 'quickjs-ng'] : [];
  if (
    provenance?.compiler?.id !== 'emscripten' || !provenance.compiler.version || !provenance.meson ||
    !dictionary(provenance.inputs, hash) || !provenance.inputs['patches/rzweb_session_api.c'] ||
    !provenance.inputs['build.sh'] || !provenance.inputs['package_runtime.py'] ||
    !dictionary(provenance.subprojects, /./) || !Object.keys(provenance.subprojects).length ||
    !dictionary(provenance.plugins, /^[a-f0-9]{40}$/) || !matches(Object.keys(provenance.plugins).sort(), plugins)
  ) throw new Error('Invalid Rizin build provenance.');
  if (
    !dictionary(databaseHashes, hash) || !databaseHashes['types/types-atomic.sdb'] ||
    !databaseHashes['types/cc-x86-64.sdb'] || !matches(databases, Object.keys(databaseHashes).sort())
  ) throw new Error('Invalid Rizin database inventory.');
}

export function parseManifest(text: string): RuntimeManifest {
  const manifest = JSON.parse(text);
  if (
    typeof manifest?.version !== 'string' ||
    !manifest.version.trim() ||
    !['stock', 'jsdec'].includes(manifest.variant) ||
    !/^[a-f0-9]{40}$/.test(manifest.source)
  ) {
    throw new Error('Invalid Rizin runtime manifest.');
  }
  for (const file of runtimeFiles) {
    const asset = manifest.assets?.[file];
    if (!Number.isSafeInteger(asset?.bytes) || asset.bytes < 1 || !/^[a-f0-9]{64}$/.test(asset.sha256)) {
      throw new Error('Invalid runtime metadata for ' + file);
    }
  }
  checkProvenance(manifest);
  return manifest;
}

// packages of 0.9.1 have the version in the names of their patches.
export const hasPatch = ({ provenance }: RuntimeManifest, name: string) =>
  ['', 'rizin-0.9.1-'].some(prefix => provenance?.inputs[`patches/${prefix}${name}.patch`]);

export const versionText = ({ version, sourceDate, variant }: RuntimeManifest) =>
  `${version}${sourceDate ? ` dev ${sourceDate}` : ''} ${variant}`;

export function checkAsset(manifest: RuntimeManifest, file: RuntimeFile, bytes: number, digest: string) {
  const expected = manifest.assets[file];
  if (bytes !== expected.bytes || digest !== expected.sha256)
    throw new Error('Runtime asset mismatch: ' + file);
}

export function checkSessionExports(module: Record<string, unknown>, manifest?: RuntimeManifest) {
  const required = [
    '_rzweb_create_session',
    '_rzweb_open_file',
    '_rzweb_cmd',
    '_rzweb_close_session',
    '_rzweb_get_last_error',
    '_rzweb_get_seek',
    '_rzweb_save_project',
    '_rzweb_load_project',
    'cwrap',
  ];
  if (manifest?.schema === 2) {
    required.push(...sessionAbi.functions.map((name) => '_' + name));
  }
  const missing = [...new Set(required)].filter((name) => typeof module[name] !== 'function');
  if (missing.length) throw new Error('Missing Rizin runtime exports: ' + missing.join(', '));
  if (manifest?.schema === 2) {
    if ((module._rzweb_abi_version as () => number)() !== sessionAbi.version) {
      throw new Error('Loaded Rizin session ABI differs from its manifest.');
    }
    if (!ArrayBuffer.isView(module.HEAPU8)) throw new Error('Missing Rizin runtime byte access.');
  }
}
