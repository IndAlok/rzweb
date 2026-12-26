import { describe, offsetsIn, type Described, type Table } from '../../../mcp/src/records';
import { shortPaths } from '../../../mcp/src/sourceLines';
import type { Work } from '../idle';
export {
  baseOf, commandOf, tables, tableSources, describe, fromHeaders, hasPlace, linkImports, placeRelocations, reportBytes, membersOf, offsetsIn, parseRecords, readTable, searchedIn, selectRecords, versionSummary,
  type Described, type Table,
} from '../../../mcp/src/records';

// how many records are described before the page gets a turn.
const PIECE = 200;

export function* describeRecords(items: readonly unknown[], table: Table, maps: unknown[], fileSize: number, raw: boolean): Work<Described[]> {
  const offsetIn = offsetsIn(maps, fileSize, raw);
  const rows: Described[] = [];
  for (const item of items) {
    rows.push(describe(item, table, offsetIn));
    if (rows.length % PIECE === 0) yield;
  }
  if (table === 'ixj') {
    const names = shortPaths(rows.flatMap(({ source }) => source ?? []));
    for (const row of rows) if (row.source) row.name = names.get(row.source) + ':' + row.line;
  }
  return rows;
}

export function sourceWindow(text: string[], line: number, radius = 4) {
  if (!Number.isSafeInteger(line) || line < 1 || line > text.length) return [];
  const start = Math.max(0, line - 1 - radius);
  return text.slice(start, line + radius).map((content, i) => ({ number: start + i + 1, content }));
}
