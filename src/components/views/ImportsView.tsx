import { useMemo } from 'react';
import type { RzImport } from '@/types/rizin';
import { linkImports } from '@/lib/rizin/records';
import type { Column } from '@/lib/rizin/tableData';
import { NativeTable, type TableControls } from './NativeTable';

const columns: Column<RzImport & { relocations: string[] }>[] = [
  { title: 'Name', value: row => row.name },
  { title: 'PLT or IAT', kind: 'address', value: row => row.plt },
  { title: 'Relocation', kind: 'address', value: row => row.relocations },
  { title: 'Library', value: row => row.libname || row.lib },
  { title: 'Binding', value: row => row.bind },
  { title: 'Type', value: row => row.type },
  { title: 'Ordinal', kind: 'number', value: row => row.ordinal },
];

export function ImportsView({ imports, relocations, ...controls }: TableControls & { imports: RzImport[]; relocations: unknown }) {
  const rows = useMemo(() => linkImports(imports, Array.isArray(relocations) ? relocations : []), [imports, relocations]);
  return <NativeTable title="Imports" rows={rows} columns={columns} copy={row => row.name} {...controls} />;
}
