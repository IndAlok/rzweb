export const runtimeFiles = ['rizin.js', 'rizin.wasm'] as const;
export type RuntimeFile = (typeof runtimeFiles)[number];
export interface Asset {
  bytes: number;
  sha256: string;
}
// the digest covers the types of parameters and results too. older packages have no such declaration and get the older checks.
export const sessionAbi = {
  version: 2,
  sha256: '06b859ab36c2e085162d8dea11e10cfd798d072cc0cef9c5bedca8b284355c24',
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
    'rzweb_open_with',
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
  // full has every plugin of its list. packages up to 0.9.1 could have jsdec alone.
  variant: 'full' | 'stock' | 'jsdec';
  plugins?: RuntimePlugin[];
  assets: Record<RuntimeFile, Asset>;
  // the signatures lie beside the engine under their digest and are read when rizin opens them.
  later?: Record<string, Asset>;
}

export interface RuntimePlugin {
  name: string;
  url: string;
  commit: string;
  license: string;
  commands: string[];
  settings: Record<string, string>;
}

// published and installed engines share one folder beside them. a package has its own inside.
export const laterFolder = 'data';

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
  const full = manifest.variant === 'full';
  if (
    provenance?.compiler?.id !== 'emscripten' || !provenance.compiler.version || !provenance.meson ||
    !dictionary(provenance.inputs, hash) || !provenance.inputs['patches/rzweb_session_api.c'] ||
    !provenance.inputs['build.sh'] || !provenance.inputs['package_runtime.py'] ||
    !dictionary(provenance.subprojects, /./) || !Object.keys(provenance.subprojects).length ||
    !dictionary(provenance.plugins, /^[a-f0-9]{40}$/) ||
    // the commits also name what a plugin is built from.
    (full ? !manifest.plugins?.length || manifest.plugins.some(({ name, commit }) => provenance.plugins[name] !== commit)
      : !matches(Object.keys(provenance.plugins).sort(), plugins))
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
    !['full', 'stock', 'jsdec'].includes(manifest.variant) ||
    !/^[a-f0-9]{40}$/.test(manifest.source)
  ) {
    throw new Error('Invalid Rizin runtime manifest.');
  }
  const named = [...runtimeFiles.map(file => [file, manifest.assets?.[file]]), ...Object.entries(manifest.later ?? {})] as [string, Asset | undefined][];
  for (const [file, asset] of named) {
    if (!asset || !Number.isSafeInteger(asset.bytes) || asset.bytes < 1 || !/^[a-f0-9]{64}$/.test(asset.sha256)) {
      throw new Error('Invalid runtime metadata for ' + file);
    }
  }
  checkProvenance(manifest);
  return manifest;
}

// packages of 0.9.1 have the version in the names of their patches.
export const hasPatch = ({ provenance }: RuntimeManifest, name: string) =>
  ['', 'rizin-0.9.1-'].some(prefix => provenance?.inputs[`patches/${prefix}${name}.patch`]);

export const hasPlugin = ({ variant, plugins }: RuntimeManifest, name: string) =>
  variant === name || !!plugins?.some(plugin => plugin.name === name);

export const versionText = ({ version, sourceDate, variant }: RuntimeManifest) =>
  `${version}${sourceDate ? ` dev ${sourceDate}` : ''}${variant === 'full' ? '' : ' ' + variant}`;

export function checkAsset(manifest: RuntimeManifest, file: RuntimeFile, bytes: number, digest: string) {
  const expected = manifest.assets[file];
  if (bytes !== expected.bytes || digest !== expected.sha256)
    throw new Error('The engine file ' + file + ' does not match its hash.');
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
