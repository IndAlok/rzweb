import { useCallback, useEffect, useRef, useState } from 'react';
import { confirmed } from '@/lib/ask';
import { ContainerReader, takeMember, type Member, type Row } from '@/lib/rizin/containers';
import { MemberBrowser } from '@/lib/rizin/memberBrowser';
import { freeSpace } from '@/lib/rizin/storageSpace';
import { formatSize } from '@/lib/utils/format';

interface Found {
  file: File;
  browser: MemberBrowser;
  // whether it has files inside is not known yet, they are listed, or one file is about to be opened.
  view: 'looking' | 'list' | 'file';
  container: boolean;
  // the file is only another way to write down the one inside.
  single: boolean;
  // the one that was taken out. without it, the picked file is opened as it is.
  member?: Member;
  problem?: string;
}

// the files inside a picked file.
export function useMembers(file: File | null) {
  const [found, setFound] = useState<Found | null>(null);
  // of the member that is being unpacked.
  const [taking, setTaking] = useState<{ name: string; done: number; total?: number; stop: AbortController } | null>(null);
  const reader = useRef<ContainerReader>(null);
  const change = useCallback((next: Partial<Found>) => setFound(before => before && { ...before, ...next }), []);

  // nothing when it was stopped.
  const take = useCallback(async ({ name, size, index }: Pick<Row, 'name' | 'size' | 'index'>, level: number[]) => {
    const stop = new AbortController();
    const tell = (done: number, total?: number) => setTaking({ name, done, total, stop });
    tell(0, size);
    try {
      return await takeMember(reader.current!, { level, index }, await freeSpace(), {
        signal: stop.signal,
        onProgress: ({ done, total }) => tell(done, total),
        onGrowth: growth => confirmed(`Unpack ${name}?`, {
          accept: 'Unpack',
          text: `Its ${formatSize(growth.packed)} become more than ${formatSize(growth.size)}. A file can be made that way to fill the storage.`,
        }).then(yes => {
          if (!yes) stop.abort();
          return yes;
        }),
      });
    } catch (error) {
      if (stop.signal.aborted) return undefined;
      throw error;
    } finally {
      setTaking(null);
    }
  }, []);

  useEffect(() => {
    if (!file) return;
    const current = reader.current = new ContainerReader(file);
    const browser = new MemberBrowser(current);
    let active = true;
    const show = (next: Partial<Found>) => { if (active) change(next); };
    setFound({ file, browser, view: 'looking', container: false, single: false });
    // the first files of a long list are there before the last.
    const quiet = browser.listen(() => { if (browser.view.reading?.done) show({ view: 'list', container: true }); });
    browser.open([]).then(async listing => {
      quiet();
      if (!listing?.single) return show({ view: listing ? 'list' : 'file', container: !!listing });
      show({ container: true, single: true });
      show({ view: 'file', member: await take({ name: file.name, index: 0 }, []) });
    }).catch((error: Error) => show({ view: 'file', problem: error.message }));
    return () => {
      active = false;
      quiet();
      browser.close();
      current.close();
    };
  }, [file, change, take]);

  const state = found?.file === file ? found : null;
  return {
    ...state, view: state?.view ?? 'looking', taking,
    take: useCallback((row: Pick<Row, 'name' | 'index'>) => take(row, found!.browser.view.level), [take, found]),
    show: change,
    // looks for known files anywhere in one that is no container.
    search: useCallback(() => {
      change({ view: 'list', member: undefined, problem: undefined });
      void found!.browser.open([], true).catch(() => undefined);
    }, [change, found]),
  };
}
