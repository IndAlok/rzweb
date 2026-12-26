import { useState } from 'react';
import { Button } from '@/components/ui';
import type { ProjectFormat } from '../../../mcp/src/projectBundle';

interface Props {
  disabled: boolean;
  // why the older format cannot hold this project.
  placed?: string;
  // the project has files beside the binary.
  attached: boolean;
  onExport: (kind: ProjectFormat, withFiles?: boolean) => void;
}

// every file that a project can be saved as, with what it is good for.
export function ProjectExports({ disabled, placed, attached, onExport }: Props) {
  const [withFiles, setWithFiles] = useState(false);
  const rows: [ProjectFormat, string, string][] = [
    ['bundle', 'Export project', 'The binary, names, notes and analysis in one file.'],
    ['without-file', 'Export without file', 'Names, notes and analysis only. It opens where the same file is in the library.'],
    ['legacy', 'Export v1', placed ?? 'For older RzWeb versions. References to addresses outside the file are left out, and only the last parameter of a signature is saved. This version restores the other parameters where it can.'],
    ['raw', 'Export .rzdb', 'For Rizin, with the binary beside it.'],
    ['raw-0.9', 'Export .rzdb for 0.9', 'The same for Rizin 0.9.'],
  ];
  return (
    <div className="grid content-start gap-4">
      <p className="text-ink-2">Each file has the present state of the project, also what is not in a snapshot yet.</p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-4 gap-y-3 max-sm:grid-cols-1 max-sm:gap-y-1">
        {rows.map(([kind, label, text], i) => (
          <div key={kind} className="contents">
            <dt><Button variant={i ? 'outline' : undefined} size="sm" className="w-full" disabled={disabled || kind === 'legacy' && !!placed} onClick={() => onExport(kind, withFiles)}>{label}</Button></dt>
            <dd className="pt-1 max-sm:pb-2 max-sm:pt-0">
              {text}
              {kind === 'bundle' && attached && <label className="mt-1.5 flex items-start gap-1.5">
                <input type="checkbox" className="mt-0.5" checked={withFiles} onChange={event => setWithFiles(event.target.checked)} />
                <span>Put the attached files into the project file. <span className="text-ink-2">Without them it only names them with their SHA-256.</span></span>
              </label>}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
