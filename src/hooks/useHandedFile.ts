import { useEffect, useRef } from 'react';
import { toast } from '@/lib/toast';

interface LaunchQueue {
  setConsumer: (take: (launch: { files?: readonly FileSystemFileHandle[] }) => void) => void;
}

// public/share.js put it there.
async function sharedFile() {
  const cache = await caches.open('rzweb-shared');
  const stored = await cache.match('file');
  if (!stored) throw new Error('Choose it here instead.');
  const name = decodeURIComponent(stored.headers.get('File-Name')!);
  const file = new File([await stored.blob()], name);
  await cache.delete('file');
  const count = Number(stored.headers.get('File-Count'));
  if (count > 1) toast.info(`Took ${name}, the first of ${count} files.`);
  return file;
}

// a file that came with the start of the installed app: opened in the file manager, or shared by another app.
export function useHandedFile(take: (file: File) => void) {
  const latest = useRef(take);
  latest.current = take;
  useEffect(() => {
    const read = (file: Promise<File>, what: string) => file.then(file => latest.current(file),
      error => toast.error(`${what} could not be read. ${error instanceof Error ? error.message : error}`));
    (window as { launchQueue?: LaunchQueue }).launchQueue?.setConsumer(({ files: [handle] = [] }) => {
      if (handle) void read(handle.getFile(), handle.name);
    });
    if (new URLSearchParams(location.search).has('shared')) {
      history.replaceState(history.state, '', location.pathname);
      void read(sharedFile(), 'The shared file');
    }
  }, []);
}
