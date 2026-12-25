import { useContext, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui';
import { DataTable, type DataColumn } from '@/components/ui/DataTable';
import { readBookmarks, useEngineData, ViewMemory } from '@/hooks';
import type { RizinInstance } from '@/lib/rizin';
import type { Address } from '@/lib/rizin/analysisModel';
import { getContext } from '@/lib/rizin/contextStore';
import { comparisonPart, findingColumns, findingsTable } from '../../../mcp/src/report';
import type { Comparison } from './ProjectComparison';

const columns: DataColumn<Parameters<typeof findingColumns[number]['value']>[0]>[] = findingColumns.map(column => column.title === 'Text' ? { ...column, main: true } : column);

interface Props {
  projectId: string;
  rizin: RizinInstance;
  revision: number;
  seek: (address: Address) => void;
  close: () => void;
}

export function FindingsReport({ projectId, rizin, revision, seek, close }: Props) {
  // in one question, or the table would show for a moment without the bookmarks.
  const { value: rows, error } = useEngineData(rizin, projectId, revision, async engine => engine.findings(await readBookmarks(projectId, engine)));
  const compared = useContext(ViewMemory)?.get('comparison') as Comparison | undefined;
  const [withComparison, setWithComparison] = useState(false);

  const source = async () => {
    const project = await rizin.exportedProject();
    const notes = (await getContext(projectId))?.notes || undefined;
    if (!compared || !withComparison) return { project, notes };
    const { report, project: current, baseline, summary, warnings } = compared;
    return { project, notes, comparison: comparisonPart({ project: current, baseline, summary, warnings }, report.rows) };
  };

  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogContent className="max-h-[91dvh] w-[97vw] max-w-6xl grid-cols-[minmax(0,1fr)] overflow-auto">
        <DialogHeader>
          <DialogTitle>Findings report</DialogTitle>
          <DialogDescription>Your comments, bookmarks and function names, and what is at each address. An exported report also has the notes of the project.</DialogDescription>
        </DialogHeader>
        {error ? <p role="alert" className="text-sm text-destructive">Could not read the findings. {error}</p>
          : !rows ? <p role="status" className="text-sm">Reading your comments and names…</p>
          : <div className="h-[60vh] min-h-44">
            <DataTable heading title={findingsTable.table} noun={['finding', 'findings']} rows={rows} columns={columns} source={source} leftOut={findingsTable.leftOut}
              empty="Nothing here yet. Add a comment or a bookmark, or name a function." onNavigate={address => { seek(address); close(); }}
              tools={compared && <label className="flex min-w-0 items-center gap-1">
                <input type="checkbox" checked={withComparison} onChange={event => setWithComparison(event.target.checked)} />
                <span className="break-all">Add the comparison with {compared.baseline.name}</span>
              </label>} />
          </div>}
      </DialogContent>
    </Dialog>
  );
}
