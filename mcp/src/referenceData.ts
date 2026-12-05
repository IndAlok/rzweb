import { whole } from './containers/container.js';
import { openZip, zip } from './containers/zip.js';
import { FileBytes } from './fileBytes.js';
import { hasPatch, type RuntimeManifest } from './runtimeManifest.js';
import { sha256 } from './sha256.js';
import { deviceOf } from './svd.js';
import { ToolError } from './toolError.js';
import { isRuleFile } from './yara.js';

export interface PackInfo {
  name: string;
  version: string;
  engine: string;
  license: string;
  source?: string;
}

export interface DataFile {
  path: string;
  data: Uint8Array;
}

// pack signatures lie in sigdb/<format>/<processor>/<bits>, as rizin's own. formats are record scripts.
export interface ReferenceData {
  pack?: PackInfo;
  signatures: DataFile[];
  formats: DataFile[];
  registers?: DataFile;
  device?: string;
  rules?: DataFile;
}

const packId = 'rzweb-data';
const manifestName = 'manifest.json';
const manifestLimit = 1 << 20;
const formatLimit = 1 << 20;
const packFiles = 1000;
const packBytes = 1 << 28;
const signatureFile = /\.(?:sig|pat)$/i;
const signaturePath = /^sigdb\/\w[\w.-]*\/\w[\w.-]*\/\d{1,3}\/\w[\w.+-]*\.(?:sig|pat)$/;
const formatPath = /^format\/\w[\w.+-]*$/;

const invalid = (reason: string) => new ToolError('invalid-pack', reason);
const reasonOf = (error: unknown) => error instanceof Error ? error.message : String(error);
const isText = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && value.length <= 1000;

export function checkPackInfo({ name, version, engine, license, source }: PackInfo): PackInfo {
  if (![name, version, engine, license].every(isText) || (source !== undefined && !isText(source))) {
    throw invalid('The manifest of a pack needs its name, version, engine and license.');
  }
  return { name, version, engine, license, ...(source !== undefined && { source }) };
}

// the text says why a zip is no pack. an unreadable zip throws.
function openPack(path: string, data: Uint8Array) {
  const { source } = FileBytes.of(data);
  if (!zip.matches(data.subarray(0, 64), source)) return;
  let pack, members, text;
  try {
    pack = openZip(source, false);
    members = new Map([...pack.members()].flatMap(member => member && !member.kind ? [[member.name, member] as const] : []));
    const member = members.get(manifestName);
    if (!member) return `This zip file has no ${manifestName}, which says what a pack holds.`;
    if ((member.size ?? 0) > manifestLimit) return `Its ${manifestName} is larger than ${manifestLimit / 2 ** 20} MiB.`;
    if (member.closed) return `Its ${manifestName} cannot be read. ${member.closed}`;
    text = new TextDecoder().decode(whole(pack.open(member).unpack(), manifestLimit));
  } catch (error) {
    throw invalid(`${path} is a damaged or incomplete zip file, so nothing in it can be used. ${reasonOf(error)} Get the file again and add it once more.`);
  }
  let manifest;
  try {
    manifest = JSON.parse(text);
  } catch {
    return `Its ${manifestName} is no JSON.`;
  }
  return manifest?.format === packId ? { pack, members, manifest } : `Its ${manifestName} does not have the format ${packId}.`;
}

// a format file is a rizin script, so only definitions pass and nothing else can run.
const definition = /^(?:pfn [\w.]+ "[^"`\\]*"|td "[^"`\\]*"|pfo [\w-]+)$/;

function readDefinitions(data: Uint8Array) {
  if (data.length > formatLimit) return 'It is larger than 1 MiB.';
  const lines = new TextDecoder().decode(data).split(/\r?\n/);
  const wrong = lines.findIndex(line => line.trim() && !line.startsWith('#') && !definition.test(line.trimEnd()));
  if (/^(?:pfn [\w.]+|td) +[^\s"][^"]*$/.test(lines[wrong]?.trimEnd())) {
    return `Line ${wrong + 1} has no quotes. Write ${lines[wrong].startsWith('td') ? 'td "the C type"' : 'pfn name "the format"'}.`;
  }
  if (wrong >= 0) return `Line ${wrong + 1} is no definition. Only pfn, td and pfo with a name are allowed, one on each line.`;
  return lines.some(line => line.startsWith('pfn ')) ? undefined : 'It defines no format with pfn.';
}

export function isReferenceData(path: string, data: Uint8Array) {
  if (signatureFile.test(path) || isRuleFile(path) || deviceOf(path, data) !== undefined || !readDefinitions(data)) return true;
  try {
    return typeof openPack(path, data) === 'object';
  } catch {
    return false;
  }
}

export function zipDamage(path: string, data: Uint8Array) {
  try {
    openPack(path, data);
  } catch (error) {
    return reasonOf(error);
  }
}

export async function readReferenceData(path: string, data: Uint8Array, engine?: string): Promise<ReferenceData> {
  const [ending] = signatureFile.exec(path) ?? [];
  if (ending) return { signatures: [{ path: 'signatures' + ending.toLowerCase(), data }], formats: [] };
  if (isRuleFile(path)) return { signatures: [], formats: [], rules: { path, data } };
  const device = deviceOf(path, data);
  if (device !== undefined) return { signatures: [], formats: [], device, registers: { path: 'registers.svd', data } };
  const opened = openPack(path, data);
  if (typeof opened !== 'object') {
    const wrong = opened ?? readDefinitions(data);
    if (wrong) throw invalid(path + ' is no signature file (.sig, .pat), register description (.svd), rule file (.yar, .yara), pack or format file. ' + wrong);
    return { signatures: [], formats: [{ path, data }] };
  }
  const { pack, members, manifest } = opened;
  if (manifest.schema !== 1) throw invalid('This pack was made for a newer version of RzWeb.');
  const info = checkPackInfo(manifest);
  if (info.engine !== engine) {
    throw invalid(`${info.name} ${info.version} was made for Rizin ${info.engine}, and this engine is ${engine ? 'Rizin ' + engine : 'of an unknown version'}.`);
  }
  const listed = Object.entries(manifest.files ?? {}) as [string, { bytes?: unknown; sha256?: unknown } | null][];
  if (!listed.length || listed.length > packFiles) throw invalid(`A pack holds between 1 and ${packFiles} files.`);
  const named = new Set(listed.map(([name]) => name));
  const called = (name: string) => name.trim() || JSON.stringify(name);
  const extra = [...members.keys()].find(name => name !== manifestName && !named.has(name));
  if (extra) throw invalid('The manifest does not list ' + called(extra) + '.');
  if (listed.reduce((sum, [name]) => sum + (members.get(name)?.size ?? 0), 0) > packBytes) throw invalid('This pack has more than 256 MiB of files.');
  const found: ReferenceData = { pack: info, signatures: [], formats: [] };
  for (const [name, entry] of listed) {
    const member = members.get(name);
    if (!member) throw invalid('The pack lacks ' + called(name) + '.');
    const isSignature = signaturePath.test(name);
    if (!isSignature && !formatPath.test(name)) {
      throw invalid(name + ' is in the wrong place. Signatures belong in sigdb/<format>/<processor>/<bits>, format files in format.');
    }
    const content = member.size === entry?.bytes ? whole(pack.open(member).unpack(), packBytes) : undefined;
    if (!content || await sha256(content) !== entry?.sha256) throw invalid(name + ' is not the file that the manifest describes. The pack is damaged or was changed.');
    const wrong = isSignature ? undefined : readDefinitions(content);
    if (wrong) throw invalid(name + ' cannot be used. ' + wrong);
    (isSignature ? found.signatures : found.formats).push({ path: name, data: content });
  }
  return found;
}

const groups = [
  ['Calling conventions and types', 'types'], ['System calls', 'syscall'], ['Instruction descriptions', 'opcodes'],
  ['Format descriptions', 'format'], ['Processors and platforms', 'asm', 'arch', 'reg'], ['File signatures (magic)', 'magic'],
  ['Function signatures', 'sigdb'],
] as const;

export function installedData(databases?: readonly string[]) {
  if (!databases) return;
  return groups.map(([name, ...folders]) => ({
    name, files: databases.filter(path => (folders as readonly string[]).includes(path.slice(0, path.indexOf('/')))).length,
  }));
}

export const engineFacts = (manifest: RuntimeManifest) => ({
  version: manifest.version, source: manifest.source, sourceDate: manifest.sourceDate, variant: manifest.variant,
  plugins: manifest.plugins?.map(({ name, url, commit, license, commands }) => ({ name, url, commit, license, commands })),
  sessionAbi: manifest.sessionAbi?.version, databases: manifest.databases?.length, data: installedData(manifest.databases),
  hasHeaderImport: hasPatch(manifest, 'header-status'),
  functions: manifest.sessionAbi?.functions, toolchain: manifest.provenance?.compiler,
});
