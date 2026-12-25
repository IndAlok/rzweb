import { useMemo } from 'react';
import { DataTable, type DataColumn, type TableControls } from '@/components/ui/DataTable';
import type { RzImport } from '@/types/rizin';
import { useEngineData } from '@/hooks';
import type { RizinInstance } from '@/lib/rizin';
import { linkedLibraries, symbolVersions, type SavedLibrary } from '@/lib/rizin/linkedLibraries';
import { linkImports } from '@/lib/rizin/records';
import { findProvider, type Provider } from '../../../mcp/src/libraries';

type Row = RzImport & { relocations: string[]; provider?: Provider | null };

const columns: DataColumn<Row>[] = [
  { title: 'PLT or IAT', kind: 'address', value: row => row.plt },
  { title: 'Name', main: true, tone: 'text-lib', value: row => row.name },
  { title: 'Relocation', kind: 'address', value: row => row.relocations },
  { title: 'Library', value: row => row.libname || row.lib },
  { title: 'Binding', value: row => row.bind },
  { title: 'Type', value: row => row.type },
  { title: 'Ordinal', kind: 'number', value: row => row.ordinal },
];

interface Props extends TableControls {
  imports: RzImport[];
  relocations: unknown;
  rizin: RizinInstance;
  revision: number;
  onLibrary: (provider: Provider) => void;
}

export function ImportsView({ imports, relocations, rizin, revision, onLibrary, ...controls }: Props) {
  const { value: linked, error } = useEngineData<SavedLibrary[]>(rizin, 'linked libraries', revision, linkedLibraries, !rizin.currentFile?.target);
  const { value: versions, error: unversioned } = useEngineData(rizin, 'symbol versions', 0, symbolVersions, !!linked?.length);
  const rows = useMemo(() => linkImports(imports, Array.isArray(relocations) ? relocations : [])
    .map((row): Row => ({ ...row, provider: linked && versions && findProvider(row, linked, versions) })), [imports, relocations, linked, versions]);
  const shown = useMemo((): DataColumn<Row>[] => [...columns, {
    title: 'Found in', value: ({ provider }) => provider ? provider.file.path + ' ' + provider.address
      : linked?.length ? versions && 'Not in a linked library' : linked && 'No linked library',
    render: ({ provider }, text) => provider
      ? <button type="button" tabIndex={-1} className="truncate underline underline-offset-2" onClick={() => onLibrary(provider)}>Open in {provider.file.path}</button> : text,
  }], [linked, versions, onLibrary]);
  return <DataTable title="Imports" noun={['import', 'imports']} rows={rows} columns={shown} empty="This file imports nothing by name." {...controls}
    menu={({ provider }) => provider ? [{ label: 'Open in ' + provider.file.path, run: () => onLibrary(provider) }] : []}
    tools={error || unversioned ? <span role="alert" className="text-danger">Could not read a linked library. {error || unversioned}</span>
      : linked && !linked.length && imports.length > 0 && <span className="text-ink-2">Link a library in Explorer, Libraries, to follow its imports.</span>} />;
}
