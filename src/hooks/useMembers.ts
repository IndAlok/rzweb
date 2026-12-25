import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { confirmed } from '@/lib/ask';
import { ContainerReader, takeMember, type Member, type Row } from '@/lib/rizin/containers';
import { fileHeader } from '@/lib/rizin/fileHeader';
import { MemberBrowser } from '@/lib/rizin/memberBrowser';
import { freeSpace } from '@/lib/rizin/storageSpace';
import { formatSize } from '@/lib/utils/format';
import { codeOf } from '../../mcp/src/toolError';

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

const nothing = () => () => undefined;

// the files inside a picked file. `whole` means that the file itself is wanted, whatever is in it.
export function useMembers(file: File, whole = false) {
  const [found, setFound] = useState<Found | null>(null);
  // of the member that is being unpacked.
  const [taking, setTaking] = useState<{ name: string; done: number; total?: number; stop: AbortController } | null>(null);
  const reader = useRef<ContainerReader>(null);
  const change = useCallback((next: Partial<Found>) => setFound(before => before && { ...before, ...next }), []);

  // nothing when it was stopped. `itself` means the packed file and not the one inside.
  const take = useCallback(async ({ name, size, index }: Pick<Row, 'name' | 'size' | 'index'>, level: number[], itself?: boolean) => {
    const stop = new AbortController();
    let state = { name, done: 0, total: size, stop };
    // most of them are out before anybody could read this.
    let quiet = true;
    const timer = setTimeout(() => {
      quiet = false;
      setTaking(state);
    }, 200);
    try {
      return await takeMember(reader.current!, { level, index, itself }, await freeSpace(), {
        signal: stop.signal,
        onProgress: ({ done, total }) => {
          state = { ...state, done, total };
          if (!quiet) setTaking(state);
        },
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
      clearTimeout(timer);
      setTaking(null);
    }
  }, []);

  useEffect(() => {
    const current = reader.current = new ContainerReader(file);
    const browser = new MemberBrowser(current);
    let active = true;
    // a program is a program first, also when it unpacks an archive of its own.
    let itself = whole;
    const show = (next: Partial<Found>) => { if (active) change(next); };
    const list = () => show(itself ? { container: true } : { view: 'list', container: true });
    setFound({ file, browser, view: whole ? 'file' : 'looking', container: false, single: false });
    file.slice(0, 65536).arrayBuffer().then(head => {
      if (!fileHeader(head)) return;
      itself = true;
      show({ view: 'file' });
    }, () => undefined);
    // the first files of a long list are there before the last.
    const quiet = browser.listen(() => { if (browser.view.reading?.done) list(); });
    browser.open([]).then(async listing => {
      quiet();
      if (!listing) {
        // a search starts it again.
        current.close();
        return show({ view: 'file' });
      }
      itself ||= listing.behind;
      if (!listing.single) return itself ? show({ view: 'file', container: true }) : list();
      show({ container: true, single: true });
      show({ view: 'file', member: itself ? undefined : await take({ name: file.name, index: 0 }, []) });
    }).catch((error: Error) => show({ view: 'file', problem: error.message }));
    return () => {
      active = false;
      quiet();
      browser.close();
      current.close();
    };
  }, [file, whole, change, take]);

  const state = found?.file === file ? found : null;
  return {
    ...state, view: state?.view ?? (whole ? 'file' : 'looking'), taking,
    list: useSyncExternalStore(found?.browser.listen ?? nothing, () => found?.browser.view),
    take: useCallback(async (row: Pick<Row, 'name' | 'index'>, itself?: boolean) => {
      const { level } = found!.browser.view;
      change({ problem: undefined });
      try {
        return await take(row, level, itself);
      } catch (error) {
        if (itself || codeOf(error) !== 'open-failed') throw error;
        // what is packed in it is damaged. when the file itself is, this fails as well.
        const whole = await take(row, level, true);
        change({ problem: (error as Error).message });
        return whole;
      }
    }, [take, found, change]),
    show: change,
    // looks for known files anywhere in one that is no container.
    search: useCallback(() => {
      change({ view: 'list', container: true, member: undefined, problem: undefined });
      void found!.browser.open([], true).catch(() => undefined);
    }, [change, found]),
  };
}
