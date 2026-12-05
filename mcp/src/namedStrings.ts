import { parseNativeJson } from './nativeJson.js';
import { readScan, standardScan } from './stringScan.js';

type Run = (command: string) => string;
interface Placed {
  paddr?: number;
  size?: number;
  string?: string;
}

// bytes from entry start to text. java counts from the constant's tag.
const leads: Record<string, number> = { dalvik: 0, java: 3, luac: 0, pyc: 0 };

// these formats store strings with lengths, which a byte scan reads as letters, so use the table.
// stale: the bytes changed after rizin read it.
export function namedStrings<Row extends object>(run: Run, rows: Row[], stale = false): (Row & { named?: true })[] {
  // ij answers without a loaded program, iIj does not.
  const lead = leads[(parseNativeJson(run('ij')) as { bin?: { arch?: string } } | null)?.bin?.arch ?? ''];
  if (lead === undefined) return rows;
  const { minimum, encoding } = readScan(run);
  if (encoding !== standardScan.encoding) return rows;
  const place = (row: Placed) => ({ row: row as Row, text: row.string ?? '', from: row.paddr ?? 0, to: (row.paddr ?? 0) + (row.size ?? 0) });
  const order = (a: { from: number }, b: { from: number }) => a.from - b.from;
  const found = rows.map(place).sort(order);
  const named = (parseNativeJson(run('izj')) as Row[]).map(place).sort(order);
  const covered = new Set<Row>();
  const kept: typeof named = [];
  let first = 0;
  for (const entry of named) {
    while (first < found.length && found[first].to <= entry.from) first++;
    const over = [];
    for (let i = first; i < found.length && found[i].from < entry.to + lead; i++) over.push(found[i]);
    if (stale && !over.some(({ text }) => text.includes(entry.text))) continue;
    for (const { row } of over) covered.add(row);
    if (minimum <= standardScan.minimum || entry.text.length >= minimum) kept.push({ ...entry, row: { ...entry.row, named: true } });
  }
  return [...kept, ...found.filter(({ row }) => !covered.has(row))].sort(order).map(({ row }) => row);
}
