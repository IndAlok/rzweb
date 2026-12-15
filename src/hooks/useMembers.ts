import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { confirmed } from '@/lib/ask';
import { ContainerReader, takeMember, type Growth, type Member, type Row } from '@/lib/rizin/containers';
import { fileHeader } from '@/lib/rizin/fileHeader';
import { MemberBrowser } from '@/lib/rizin/memberBrowser';
import { freeSpace } from '@/lib/rizin/storageSpace';
import { formatSize } from '@/lib/utils/format';
import { codeOf } from '../../mcp/src/toolError';

interface Found {
  file: File;
  browser: MemberBrowser;
  view: 'looking' | 'list' | 'file';
  container: boolean;
  single: boolean;
  member?: Member;
  problem?: string;
}

const nothing = () => () => undefined;

const allowed = (name: string, { size, packed }: Growth) => confirmed(`Unpack ${name}?`, {
  accept: 'Unpack',
  text: `Its ${formatSize(packed)} become more than ${formatSize(size)}. A file can be made that way to fill the storage.`,
});

export function useMembers(file: File, whole = false) {
  const [found, setFound] = useState<Found | null>(null);
  const [taking, setTaking] = useState<{ name: string; done: number; total?: number; stop: AbortController } | null>(null);
  const reader = useRef<ContainerReader>(null);
  const change = useCallback((next: Partial<Found>) => setFound(before => before && { ...before, ...next }), []);

  const take = useCallback(async ({ name, size, index }: Pick<Row, 'name' | 'size' | 'index'>, level: number[], itself?: boolean) => {
    const stop = new AbortController();
    let state = { name, done: 0, total: size, stop };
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
        onGrowth: growth => allowed(name, growth).then(yes => {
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
    const browser = new MemberBrowser(current, growth => allowed(file.name, growth));
    let active = true;
    // a program stays a program even if it unpacks its own archive.
    let itself = whole;
    const show = (next: Partial<Found>) => { if (active) change(next); };
    const list = () => show(itself ? { container: true } : { view: 'list', container: true });
    setFound({ file, browser, view: whole ? 'file' : 'looking', container: false, single: false });
    file.slice(0, 65536).arrayBuffer().then(head => {
      if (!fileHeader(head)) return;
      itself = true;
      show({ view: 'file' });
    }, () => undefined);
    const quiet = browser.listen(() => { if (browser.view.reading?.done) list(); });
    browser.open([]).then(async listing => {
      quiet();
      if (!listing) {
        current.close();
        return show({ view: 'file' });
      }
      itself ||= listing.behind;
      if (!listing.single) return itself ? show({ view: 'file', container: true }) : list();
      show({ container: true, single: true });
      show({ view: 'file', member: itself ? undefined : await take({ name: file.name, index: 0 }, []) });
    }).catch((error: Error) => show({ view: 'file', container: !!browser.view.listing, problem: error.message }));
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
        // damaged packed content. a damaged file fails here too.
        const whole = await take(row, level, true);
        change({ problem: (error as Error).message });
        return whole;
      }
    }, [take, found, change]),
    show: change,
    search: useCallback(() => {
      change({ view: 'list', container: true, member: undefined, problem: undefined });
      void found!.browser.open([], true).catch(() => undefined);
    }, [change, found]),
  };
}
