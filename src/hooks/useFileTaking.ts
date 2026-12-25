import { useEffect, useRef, useState } from 'react';
import { toast } from '@/lib/toast';
import { projectName } from '../../mcp/src/names';

const asks = () => document.querySelector('[role=dialog], [role=alertdialog]');
const hasFiles = (data: DataTransfer | null) => !!data && Array.from(data.types).includes('Files');

// takes a file that is dropped or pasted anywhere on the page. true while one is held over it.
export function useFileTaking(take: (file: File) => void) {
  const latest = useRef(take);
  latest.current = take;
  const [over, setOver] = useState(false);

  useEffect(() => {
    // without this the browser leaves the page for a file that is dropped beside the field.
    const drag = (event: DragEvent) => {
      if (!hasFiles(event.dataTransfer)) return;
      event.preventDefault();
      const free = !asks();
      event.dataTransfer!.dropEffect = free ? 'copy' : 'none';
      setOver(free);
    };
    // the pointer left the window when it goes to no element.
    const leave = (event: DragEvent) => { if (!event.relatedTarget) setOver(false); };
    const drop = (event: DragEvent) => {
      // an editor that took it has its text already.
      if (event.defaultPrevented || !hasFiles(event.dataTransfer)) return;
      event.preventDefault();
      setOver(false);
      const { files } = event.dataTransfer!;
      if (!files.length || asks()) return;
      latest.current(files[0]);
      if (files.length > 1) toast.info(`Took ${projectName(files[0].name)}, the first of ${files.length} files.`);
    };
    const paste = (event: ClipboardEvent) => {
      const [file] = event.clipboardData?.files ?? [];
      if (!file || asks() || (event.target as Element | null)?.closest?.('input:not([type=file]), textarea, [contenteditable=true]')) return;
      event.preventDefault();
      latest.current(file);
    };
    window.addEventListener('dragover', drag);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    window.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('dragover', drag);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
      window.removeEventListener('paste', paste);
    };
  }, []);
  return over;
}
