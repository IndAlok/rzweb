import { useMemo } from 'react';
import type { RzExport } from '@/types/rizin';
import { fileOffset, type Column } from '@/lib/rizin/tableData';
import { NativeTable, type TableControls } from './NativeTable';

export function ExportsView({ exports: entries, imageSize, ...controls }: TableControls & { exports: RzExport[]; imageSize: number }) {
  const columns = useMemo<Column<RzExport>[]>(() => [
    { title: 'Name', value: row => row.name },
    { title: 'Virtual address', kind: 'address', value: row => row.vaddr },
    { title: 'File offset', kind: 'file', value: row => fileOffset(row.paddr, imageSize) },
    { title: 'Size', kind: 'number', value: row => row.size },
    { title: 'Type', value: row => row.type },
    { title: 'Binding', value: row => row.bind },
    { title: 'Demangled', value: row => row.demname },
    { title: 'Flag', value: row => row.flagname },
    { title: 'Ordinal', kind: 'number', value: row => row.ordinal },
  ], [imageSize]);
  return <NativeTable title="Exports" rows={entries} columns={columns} copy={row => row.name} {...controls} />;
}
