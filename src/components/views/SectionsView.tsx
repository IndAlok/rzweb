import { useMemo } from 'react';
import type { RzSection } from '@/types/rizin';
import { fileOffset, lastByte, type Column } from '@/lib/rizin/tableData';
import { NativeTable, type TableControls } from './NativeTable';

function fileStart(section: RzSection, fileSize: number) {
  if (!section.size || section.type?.toLowerCase().includes('nobits')) return null;
  return fileOffset(section.paddr, fileSize);
}

export function SectionsView({ sections, imageSize, ...controls }: TableControls & { sections: RzSection[]; imageSize: number }) {
  const largest = useMemo(() => sections.reduce((max, row) => Math.max(max, Number(row.size) || 0), 1), [sections]);
  const columns = useMemo<Column<RzSection>[]>(() => [
    { title: 'Name', value: row => row.name },
    { title: 'Permissions', value: row => row.perm },
    { title: 'Virtual address', kind: 'address', value: row => row.vaddr },
    { title: 'Last virtual byte', kind: 'address', value: row => lastByte(row.vaddr, row.vsize ?? row.size) },
    { title: 'File offset', kind: 'file', value: row => fileStart(row, imageSize) },
    { title: 'Last file byte', kind: 'file', value: row => fileOffset(lastByte(fileStart(row, imageSize), row.size), imageSize) },
    { title: 'Size', kind: 'number', value: row => row.size },
    { title: 'Virtual size', kind: 'number', value: row => row.vsize },
    { title: 'Type', value: row => row.type },
    { title: 'Flags', value: row => Array.isArray(row.flags) ? row.flags.join(', ') : row.flags },
  ], [imageSize]);
  return <NativeTable title="Sections" rows={sections} columns={columns} copy={row => row.name}
    render={(row, column) => {
      if (column === 'Permissions') return <span className="tracking-wider">{row.perm}</span>;
      if (column === 'Size') return (
        <span className="flex items-center justify-end gap-2">
          {row.size}
          <span aria-hidden className="w-12 overflow-hidden rounded bg-muted">
            <span className="block h-1.5 bg-primary/65" style={{ width: (100 * row.size / largest) + '%' }} />
          </span>
        </span>
      );
    }} {...controls} />;
}
