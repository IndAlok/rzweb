import { whyUnavailable } from './unavailable.js';
import { Input } from './containers/bytes.js';
import { gunzip } from './containers/packed.js';
import type { RuntimeManifest } from './runtimeManifest.js';

// beside the engine. the ending keeps web servers from unpacking it on the way.
export const inventoryFile = 'inventory.bin';

export const dispositions = ['verified', 'partial', 'unverified', 'unsupported', 'regression'] as const;
export type Disposition = (typeof dispositions)[number];

export interface RuntimeEvidence {
  suite: string;
  // a test of the page or the mcp server is named by its assertion instead.
  fixture?: string;
  status: 'equal' | 'unavailable' | 'different';
  stage?: string;
  command?: string;
  assertion?: string;
}

export interface RuntimeItem {
  family: string;
  interface: 'session' | 'distribution' | 'cli' | 'mcp' | 'page';
  owner?: string;
  // the rizin version at which an item that is not verified has to be looked at again.
  review?: string;
  status: Disposition;
  reason: string;
  lastPassingBuild?: string;
  checks?: RuntimeEvidence[];
  declaration?: Record<string, unknown>;
  nativeDeclaration?: Record<string, unknown>;
}

export interface RuntimeInventory {
  schema: 1;
  version: string;
  source: string;
  build: string;
  variant: RuntimeManifest['variant'];
  items: Record<string, RuntimeItem>;
  fixtures: Record<string, string>;
  coverage: Record<string, Record<Disposition | 'applicable', number>>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// the file of a package is packed, the one of a comparison run is not. the oldest browsers have no unpacker of their own.
export function inventoryText(data: Uint8Array): string {
  if (data[0] !== 0x1f) return new TextDecoder().decode(data);
  const decoder = new TextDecoder();
  let text = '';
  const source = { size: data.length, read: (at: number, target: Uint8Array) => target.set(data.subarray(at, at + target.length)) };
  for (const chunk of gunzip(new Input(source))) text += decoder.decode(chunk, { stream: true });
  return text + decoder.decode();
}

export function parseInventory(text: string, manifest: RuntimeManifest, build: string): RuntimeInventory {
  const report = JSON.parse(text) as RuntimeInventory;
  if (
    report?.schema !== 1 || report.version !== manifest.version || report.source !== manifest.source ||
    report.build !== build || report.variant !== manifest.variant || !/^[0-9a-f]{64}$/.test(build) ||
    !isRecord(report.items) || !Object.keys(report.items).length || !isRecord(report.fixtures) ||
    !isRecord(report.coverage)
  ) throw new Error('The native report does not identify this runtime.');

  const coverage = new Map<string, Record<Disposition | 'applicable', number>>();
  for (const [id, row] of Object.entries(report.items)) {
    if (
      !id.includes('/') || !row || !dispositions.includes(row.status) || typeof row.family !== 'string' ||
      !row.family || !['session', 'distribution', 'cli', 'mcp', 'page'].includes(row.interface) ||
      typeof row.reason !== 'string' || !row.reason ||
      (row.checks !== undefined && (!Array.isArray(row.checks) || row.checks.some((check) =>
        !check || typeof check.suite !== 'string' || !['equal', 'unavailable', 'different'].includes(check.status) ||
        (check.fixture === undefined ? !check.assertion : !/^[a-f0-9]{64}$/.test(report.fixtures[check.fixture]))
      ))) ||
      (row.status === 'verified' && (row.lastPassingBuild !== build ||
        (row.interface !== 'distribution' && !row.checks?.length) ||
        row.checks?.some((check) => check.status !== 'equal')))
    ) throw new Error('Incomplete native evidence for ' + id);
    const key = row.interface + '/' + row.family;
    const counts = coverage.get(key) ?? {
      verified: 0, partial: 0, unsupported: 0, unverified: 0, regression: 0, applicable: 0,
    };
    counts[row.status]++;
    if (row.status !== 'unsupported') counts.applicable++;
    coverage.set(key, counts);
  }
  if (Object.keys(report.coverage).length !== coverage.size) throw new Error('Incomplete native coverage.');
  for (const [key, counts] of coverage) {
    for (const status of [...dispositions, 'applicable'] as const) {
      if (counts[status] !== report.coverage[key]?.[status]) throw new Error('Coverage mismatch for ' + key);
    }
  }
  for (const id of [
    ...manifest.databases?.map((name) => 'data/' + name) ?? [],
    ...manifest.sessionAbi?.functions.map((name) => 'abi/' + name) ?? [],
  ]) {
    if (!report.items[id]) throw new Error('Missing runtime record for ' + id);
  }
  return report;
}

export interface CommandMark {
  status: Exclude<Disposition, 'verified'>;
  reason: string;
}

// the commands that nobody may take for verified. those that cannot run here say so themselves.
export function commandMarks(report: RuntimeInventory) {
  const kind = 'command/';
  return Object.entries(report.items).flatMap(([id, { status, reason }]): [string, CommandMark][] =>
    id.startsWith(kind) && status !== 'verified' && !whyUnavailable(id.slice(kind.length)) ? [[id.slice(kind.length), { status, reason }]] : []);
}

export function filterInventory(
  report: RuntimeInventory, search = '', status?: Disposition, family?: string,
) {
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return Object.entries(report.items).filter(([id, row]) => {
    if (status && row.status !== status) return false;
    if (family && row.interface + '/' + row.family !== family) return false;
    if (!terms.length) return true;
    const text = [id, row.family, row.interface, row.reason, JSON.stringify(row.declaration)].join(' ').toLowerCase();
    return terms.every((term) => text.includes(term));
  });
}
