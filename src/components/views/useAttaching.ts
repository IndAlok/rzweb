import { useState } from 'react';
import { reasonOf } from '@/lib/rizin/projectInfo';
import type { RizinInstance } from '@/lib/rizin';
import type { FilesChange, NewFile } from '@/lib/rizin/sessionFiles';
import { wholeFileBytes } from '../../../mcp/src/fileBytes';

export async function bytesOf(file: File) {
  if (file.size > wholeFileBytes) throw new Error(`${file.name} is larger than 100 MiB. Open a library of that size as a project of its own and link it in the Libraries table.`);
  return new Uint8Array(await file.arrayBuffer());
}

// one change of the attached files at a time, with what it does and why it failed. each answers whether it worked.
export function useAttaching(rizin: RizinInstance) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  async function work(text: string, task: () => Promise<unknown>) {
    setBusy(text);
    setError('');
    try {
      await task();
      return true;
    } catch (problem) {
      setError(reasonOf(problem));
      return false;
    } finally {
      setBusy('');
    }
  }
  const change = (text: string, next: () => Promise<FilesChange>) => work(text, async () => rizin.projectFiles(await next()));
  const read = (chosen: File[], role?: NewFile['role']) => change('Adding ' + (chosen.length === 1 ? chosen[0].name : `${chosen.length} files`) + '…',
    async () => ({ add: await Promise.all(chosen.map(async file => ({ path: file.name, role, data: await bytesOf(file) }))) }));
  return { busy, error, work, change, read };
}

export type Attaching = ReturnType<typeof useAttaching>;
