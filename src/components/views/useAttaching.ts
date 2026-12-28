import { useState } from 'react';
import { noteShown } from '@/lib/failures';
import { reasonOf } from '@/lib/rizin/projectInfo';
import type { RizinInstance } from '@/lib/rizin';
import { tryDebugFiles } from '@/lib/rizin/debugCompanion';
import type { FilesChange, NewFile } from '@/lib/rizin/sessionFiles';
import { leftBehind, type ProjectFile } from '../../../mcp/src/projectFiles';
import { wholeFileBytes } from '../../../mcp/src/fileBytes';

export async function bytesOf(file: File, role?: NewFile['role']) {
  if (role !== 'debug' && file.size > wholeFileBytes) throw new Error(`${file.name} is larger than 100 MiB. Open a library of that size as a project of its own and link it in the Libraries table.`);
  return new Uint8Array(await file.arrayBuffer());
}

// one attachment change at a time. each resolves to whether it worked.
export function useAttaching(rizin: RizinInstance) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notes, setNotes] = useState<string[]>([]);

  async function work(text: string, task: () => Promise<unknown>) {
    setBusy(text);
    setError('');
    setNotes([]);
    try {
      await task();
      return true;
    } catch (problem) {
      noteShown('attach', problem);
      setError(reasonOf(problem));
      return false;
    } finally {
      setBusy('');
    }
  }
  const change = (text: string, next: () => Promise<FilesChange>, note?: string) => work(text, async () => {
    const files = await next();
    await tryDebugFiles(rizin, files);
    setNotes([...(await rizin.projectFiles(files)).flatMap(({ note }) => note ?? []), ...(note ? [note] : [])]);
  });
  const read = (chosen: File[], role?: NewFile['role']) => change('Adding ' + (chosen.length === 1 ? chosen[0].name : `${chosen.length} files`) + '…',
    async () => ({ add: await Promise.all(chosen.map(async file => ({ path: file.name, role, data: await bytesOf(file, role) }))) }));
  return { busy, error, notes, work, change, read };
}

export const takesBack = ({ temporary }: RizinInstance, them = 'them') => temporary ? '' : ` To take ${them} back, restore an earlier version in Project history.`;

const oneByOne = { apply_signatures: ' You can also rename the functions one by one.', load_registers: ' You can also remove the flags one by one.', search_yara: ' The next search with rules replaces them.' };
export function stayNote(rizin: RizinInstance, removed: ProjectFile) {
  const left = leftBehind(removed);
  return left && left.text + takesBack(rizin) + oneByOne[left.applied];
}

export type Attaching = ReturnType<typeof useAttaching>;
