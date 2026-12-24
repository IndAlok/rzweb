import { useMemo } from 'react';
import { DataTable, type DataColumn, type TableControls } from '@/components/ui/DataTable';
import type { RzExport } from '@/types/rizin';
import { fileOffset } from '@/lib/rizin/tableData';

export function ExportsView({ exports: entries, imageSize, ...controls }: TableControls & { exports: RzExport[]; imageSize: number }) {
  const columns = useMemo<DataColumn<RzExport>[]>(() => [
    { title: 'Virtual address', kind: 'address', value: row => row.vaddr },
    { title: 'Name', main: true, tone: row => row.type === 'FUNC' ? 'text-func' : row.type === 'OBJ' ? 'text-data' : undefined, value: row => row.name },
    { title: 'File offset', kind: 'file', value: row => fileOffset(row.paddr, imageSize) },
    { title: 'Size', kind: 'number', value: row => row.size },
    { title: 'Type', value: row => row.type },
    { title: 'Binding', value: row => row.bind },
    { title: 'Demangled', value: row => row.demname },
    { title: 'Flag', value: row => row.flagname },
    { title: 'Ordinal', kind: 'number', value: row => row.ordinal },
  ], [imageSize]);
  return <DataTable title="Exports" noun={['export', 'exports']} rows={entries} columns={columns} empty="This file exports nothing by name." {...controls} />;
}
