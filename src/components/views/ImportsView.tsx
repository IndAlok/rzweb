import { useMemo } from 'react';
import type { RzImport } from '@/types/rizin';
import { useEngineData } from '@/hooks';
import type { RizinInstance } from '@/lib/rizin';
import { linkedLibraries, type SavedLibrary } from '@/lib/rizin/linkedLibraries';
import { linkImports } from '@/lib/rizin/records';
import type { Column } from '@/lib/rizin/tableData';
import { findProvider, type Provider } from '../../../mcp/src/libraries';
import { NativeTable, type TableControls } from './NativeTable';

type Row = RzImport & { relocations: string[]; provider?: Provider | null };

const columns: Column<Row>[] = [
  { title: 'Name', value: row => row.name },
  { title: 'PLT or IAT', kind: 'address', value: row => row.plt },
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
  const rows = useMemo(() => linkImports(imports, Array.isArray(relocations) ? relocations : [])
    .map((row): Row => ({ ...row, provider: linked && findProvider(row, linked) })), [imports, relocations, linked]);
  const shown = useMemo((): Column<Row>[] => [...columns, {
    title: 'Found in', value: ({ provider }) => provider ? provider.file.path + ' ' + provider.address
      : linked?.length ? 'Not in a linked library' : linked && 'No linked library',
  }], [linked]);
  return <NativeTable title="Imports" rows={rows} columns={shown} copy={row => row.name} {...controls}
    tools={error ? <span role="alert" className="text-destructive">Could not read a linked library. {error}</span>
      : linked && !linked.length && imports.length > 0 && <span className="text-muted-foreground">Link a library in Explorer, Libraries, to follow its imports.</span>}
    render={({ provider }, title) => title === 'Found in' && provider
      ? <button type="button" className="break-all text-left text-code-address underline-offset-4 hover:underline" onClick={() => onLibrary(provider)}>Open in {provider.file.path}</button> : undefined} />;
}
