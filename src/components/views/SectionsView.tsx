import { useMemo } from 'react';
import { DataTable, type DataColumn, type TableControls } from '@/components/ui/DataTable';
import type { RzSection } from '@/types/rizin';
import { fileOffset, lastByte } from '@/lib/rizin/tableData';

function fileStart(section: RzSection, fileSize: number) {
  if (!section.size || section.type?.toLowerCase().includes('nobits')) return null;
  return fileOffset(section.paddr, fileSize);
}

const BAR = 48;

export function SectionsView({ sections, imageSize, ...controls }: TableControls & { sections: RzSection[]; imageSize: number }) {
  const columns = useMemo<DataColumn<RzSection>[]>(() => {
    const largest = sections.reduce((max, row) => Math.max(max, Number(row.size) || 0), 1);
    return [
      { title: 'Virtual address', kind: 'address', value: row => row.vaddr },
      { title: 'Name', main: true, value: row => row.name },
      // rizin has a fourth sign in front, for memory that is shared.
      { title: 'Permissions', value: row => row.perm, render: (_, text) => text.replace(/^-(?=...$)/, '') },
      { title: 'Size', kind: 'number', value: row => row.size, extra: 8, render: (row, text) => (
        <>
          {text}
          {/* a drawing keeps its colour in a selected row. */}
          <svg aria-hidden="true" width={BAR} height="8" className="ml-2 inline-block text-ink-3">
            <rect width={BAR} height="8" fill="currentColor" opacity="0.2" /><rect width={Math.max(1, BAR * row.size / largest)} height="8" fill="currentColor" />
          </svg>
        </>
      ) },
      { title: 'Virtual size', kind: 'number', value: row => row.vsize },
      { title: 'File offset', kind: 'file', value: row => fileStart(row, imageSize) },
      { title: 'Last file byte', kind: 'file', value: row => fileOffset(lastByte(fileStart(row, imageSize), row.size), imageSize) },
      { title: 'Last virtual byte', kind: 'address', value: row => lastByte(row.vaddr, row.vsize ?? row.size) },
      { title: 'Type', value: row => row.type },
      { title: 'Flags', value: row => Array.isArray(row.flags) ? row.flags.join(', ') : row.flags },
    ];
  }, [sections, imageSize]);
  return <DataTable title="Sections" noun={['section', 'sections']} rows={sections} columns={columns} empty="This file has no sections." {...controls} />;
}
