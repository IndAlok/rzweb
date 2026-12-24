export {
  commandOf, tables, tableSources, describe, linkImports, membersOf, offsetsIn, parseRecords, readTable, recordContent, selectRecords, sortedBy, versionSummary,
  type Table, type RecordSort,
} from '../../../mcp/src/records';

export function sourceWindow(text: string[], line: number, radius = 4) {
  if (!Number.isSafeInteger(line) || line < 1 || line > text.length) return [];
  const start = Math.max(0, line - 1 - radius);
  return text.slice(start, line + radius).map((content, i) => ({ number: start + i + 1, content }));
}
