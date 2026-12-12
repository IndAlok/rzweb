import { addressValue } from '../../../mcp/src/location';
import { coveredIn, describe, offsetsIn, placeMaps, type Described, type Table } from '../../../mcp/src/records';
import { shortPaths } from '../../../mcp/src/sourceLines';
import type { Work } from '../idle';
export {
  baseOf, commandOf, coveredIn, tables, tableSources, describe, fromHeaders, hasPlace, linkImports, placeRelocations, reportBytes, membersOf, offsetsIn, parseRecords, readTable, searchedIn, selectRecords, versionSummary,
  type Described, type Table,
} from '../../../mcp/src/records';

const PIECE = 200;

export function withoutCovered<Row extends { vaddr?: unknown; paddr?: unknown }>(rows: Row[], info: { maps?: unknown; files?: unknown } | null | undefined, raw = false): Row[] {
  if (!Array.isArray(info?.maps)) return rows;
  const coveredAt = coveredIn(placeMaps(info.maps, Array.isArray(info.files) ? info.files : [], raw), raw);
  let some = false;
  const marked = rows.map(row => {
    const covered = typeof row.paddr === 'number' ? coveredAt(addressValue(row.vaddr), row.paddr) : null;
    if (!covered) return row;
    some = true;
    return { ...row, vaddr: null, covered };
  });
  return some ? marked : rows;
}

export function* describeRecords(items: readonly unknown[], table: Table, maps: unknown[], fileSize: number, raw: boolean): Work<Described[]> {
  const offsetIn = offsetsIn(maps, fileSize, raw);
  const coveredAt = coveredIn(maps, raw);
  const rows: Described[] = [];
  for (const item of items) {
    rows.push(describe(item, table, offsetIn, coveredAt));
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
