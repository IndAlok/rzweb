import { useMemo } from 'react';
import { DataTable, type DataColumn, type TableControls } from '@/components/ui/DataTable';
import type { RzImport } from '@/types/rizin';
import { linkImports } from '@/lib/rizin/records';

const columns: DataColumn<RzImport & { relocations: string[] }>[] = [
  { title: 'PLT or IAT', kind: 'address', value: row => row.plt },
  { title: 'Name', main: true, tone: 'text-lib', value: row => row.name },
  { title: 'Relocation', kind: 'address', value: row => row.relocations },
  { title: 'Library', value: row => row.libname || row.lib },
  { title: 'Binding', value: row => row.bind },
  { title: 'Type', value: row => row.type },
  { title: 'Ordinal', kind: 'number', value: row => row.ordinal },
];

export function ImportsView({ imports, relocations, ...controls }: TableControls & { imports: RzImport[]; relocations: unknown }) {
  const rows = useMemo(() => linkImports(imports, Array.isArray(relocations) ? relocations : []), [imports, relocations]);
  return <DataTable title="Imports" noun={['import', 'imports']} rows={rows} columns={columns} empty="This file imports nothing by name." {...controls} />;
}
