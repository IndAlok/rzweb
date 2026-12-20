import { useMemo } from 'react';
import { DataTable, type DataColumn, type TableControls } from '@/components/ui/DataTable';
import type { RzExport } from '@/types/rizin';
import { hasPlace } from '@/lib/rizin/records';
import { fileOffset, whyNoAddress } from '@/lib/rizin/tableData';
import { symbolTone } from './functionRows';

export function ExportsView({ exports: entries, imageSize, ...controls }: TableControls & { exports: RzExport[]; imageSize: number }) {
  const columns = useMemo<DataColumn<RzExport>[]>(() => [
    { title: 'Virtual address', kind: 'address', value: row => hasPlace(row, 'iEj') ? row.vaddr : null, missing: whyNoAddress },
    { title: 'Name', main: true, tone: symbolTone, value: row => row.name },
    { title: 'Forwarded to', optional: true, value: row => row.forwarder },
    { title: 'File offset', kind: 'file', value: row => hasPlace(row, 'iEj') ? fileOffset(row.paddr, imageSize) : null },
    { title: 'Size', kind: 'number', value: row => row.size },
    { title: 'Type', value: row => row.type },
    { title: 'Binding', value: row => row.bind },
    { title: 'Demangled', value: row => row.demname },
    { title: 'Flag', value: row => row.flagname },
    { title: 'Ordinal', kind: 'number', value: row => row.ordinal },
  ], [imageSize]);
  return <DataTable title="Exports" noun={['export', 'exports']} rows={entries} columns={columns} empty="This file exports nothing by name." {...controls} />;
}
