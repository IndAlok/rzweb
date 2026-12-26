import { functionNames, ownerNames } from './analysisModel.js';
import { decodeComments, nativeComments } from './annotation.js';
import type { ExportedTable, ExportPart, ExportSource } from './exportManifest.js';
import { namedFunctions } from './functionBlocks.js';
import { sectionPositions } from './functionComparison.js';
import { compareAddresses, requireAddress, visibleMapping, type Address, type Mapping } from './location.js';
import { distance } from './locationPath.js';
import { fileOffsetOf, listedAt, type OpenFile } from './mappedPage.js';
import { list } from './nativeJson.js';
import type { AnalysisDifference } from './semanticComparison.js';
import { tableContent, type Column } from './tableContent.js';

export interface Finding {
  kind: 'Comment' | 'Bookmark' | 'Function name';
  address: string;
  text: string;
  // the function and the section with this address, and how far into them it is.
  function?: string;
  section?: string;
  fileOffset?: number;
  // what the listing shows there.
  instruction?: string;
}

export const findingColumns: Column<Finding>[] = [
  { title: 'Kind', value: row => row.kind },
  { title: 'Address', kind: 'address', value: row => row.address },
  { title: 'Text', value: row => row.text },
  { title: 'Function', value: row => row.function },
  { title: 'Instruction', value: row => row.instruction },
  { title: 'Section', value: row => row.section },
  { title: 'File offset', kind: 'file', value: row => row.fileOffset },
];

export const findingsTable: ExportedTable = { table: 'Findings', leftOut: ['comments that Rizin wrote itself'] };

// what people added to a project, by address. project is its saved analysis, raw is set for a file without a header.
export function readFindings(run: (command: string) => string, project: Uint8Array, bookmarks: { address: Address; name: string }[], raw: boolean): Finding[] {
  const native = nativeComments(run, raw);
  const comments = (list(run, 'CClj') as { offset: Address; name: string }[]).filter(({ name }) => !native(name));
  const found = [
    ...namedFunctions(project).map(({ address, name }) => ({ kind: 'Function name' as const, address, text: name })),
    ...decodeComments(comments).map(({ offset, name }) => ({ kind: 'Comment' as const, address: requireAddress(offset), text: name })),
    ...bookmarks.map(({ address, name }) => ({ kind: 'Bookmark' as const, address: requireAddress(address), text: name })),
  ].sort((a, b) => compareAddresses(a.address, b.address));

  const addresses = [...new Set(found.map(row => row.address))];
  const names = functionNames(run);
  const starts = new Map([...names].map(([start, name]) => [name, start]));
  const owners = ownerNames(run, names, addresses);
  const sectionAt = sectionPositions(raw ? [] : list(run, 'iSj') as Record<string, unknown>[]);
  const rows = list(run, 'omlj') as Mapping[];
  const files = list(run, 'olj') as OpenFile[];
  const listed = listedAt(addresses, run);
  return found.map(row => {
    const at = BigInt(row.address);
    const owner = owners.get(row.address);
    const map = visibleMapping(rows, row.address)?.map;
    const offset = map && fileOffsetOf({ map, rows, at }, files, raw);
    const section = sectionAt(row.address);
    const instruction = listed.get(row.address);
    return { ...row, ...(owner && { function: owner + distance(starts.get(owner)!, row.address) }), ...(section && { section }),
      ...(offset && { fileOffset: Number(offset) }), ...(instruction && { instruction }) };
  });
}

const fieldWords: Record<string, string> = {
  nbbs: 'blocks', edges: 'jumps between blocks', signature: 'type', calltype: 'calling convention', nargs: 'arguments', nlocals: 'local variables',
  vsize: 'size in memory', perm: 'permissions', bind: 'binding', is_imported: 'import', sha256: 'bytes', realname: 'original name', comment: 'text',
};

function differenceText({ table, baseline, current, changes = [], code }: AnalysisDifference) {
  const words = changes.map(field => fieldWords[field] ?? field);
  const [before, now] = [baseline?.data.code, current?.data.code];
  if (table !== 'functions' || !words.length || before == null || now == null) return [...words, code && 'code: ' + code].filter(Boolean).join(', ');
  return before === now ? words.join(', ') + ' (same bytes)' : [...words, 'bytes'].join(', ');
}

export const differenceColumns: Column<AnalysisDifference>[] = [
  { title: 'Records', value: row => row.table },
  { title: 'Status', value: row => row.status },
  { title: 'Baseline name', value: row => row.baseline?.name },
  { title: 'Current name', value: row => row.current?.name },
  { title: 'Baseline address', kind: 'address', value: row => row.baseline?.address },
  { title: 'Current address', kind: 'address', value: row => row.current?.address },
  { title: 'Differences', value: differenceText },
  { title: 'Match', value: row => row.shared ? row.shared.count + ' functions share this name' : row.matchedBy },
];

// what a comment says stays in its project.
export const withoutCommentText = (row: AnalysisDifference): AnalysisDifference => row.table === 'comments' ? {
  ...row, baseline: row.baseline && { ...row.baseline, data: {} }, current: row.current && { ...row.current, data: {} },
} : row;
export const differencesTable = (rows: AnalysisDifference[]): ExportedTable =>
  ({ table: 'Analysis differences', leftOut: rows.some(row => row.table === 'comments') ? ['comment texts'] : undefined });

// a comparison that goes into the report.
export function comparisonPart(source: ExportSource, rows: AnalysisDifference[]): ExportPart {
  const found = rows.filter(row => row.status !== 'unchanged');
  return { source, table: differencesTable(found), content: { ...tableContent(differenceColumns, found), records: found.map(withoutCommentText) } };
}
