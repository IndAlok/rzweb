import { useMemo } from 'react';
import type { RizinInstance } from '@/lib/rizin';
import { readSourceLines } from '@/lib/rizin/sources';
import { useSettingsStore } from '@/stores';
import { lineStarts, shortPaths } from '../../mcp/src/sourceLines';
import { useEngineData } from './useEngineData';

// the source lines for the listing, once they are turned on.
export function useSourceLines(rizin: RizinInstance | null, projectId: string | null, revision: number, visible: boolean) {
  const { showSourceLines: on, setShowSourceLines: setOn } = useSettingsStore();
  const { value, error } = useEngineData(rizin, 'source lines', revision, async engine =>
    lineStarts(await readSourceLines(engine, projectId!, await engine.projectFiles())), visible && on && !!projectId, 'source lines');
  return useMemo(() => {
    const starts = on && value ? value : undefined;
    const names = starts && shortPaths(Array.from(starts.values(), ({ file }) => file));
    return {
      on, setOn, starts, name: (file: string) => names?.get(file) ?? file,
      problem: !on ? '' : error ? 'Could not read the source lines. ' + error : value && !value.size ? 'This file names no source lines.' : '',
    };
  }, [on, setOn, value, error]);
}

export type SourceNotes = ReturnType<typeof useSourceLines>;
