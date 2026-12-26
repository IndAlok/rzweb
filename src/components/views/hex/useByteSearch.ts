import { useEffect, useMemo, useRef, useState } from 'react';
import { useKept, useSteady } from '@/hooks';
import type { RizinInstance } from '@/lib/rizin';
import { bytePattern, PAGE_HITS, type TextEncoding } from '@/lib/rizin/fileSearch';
import { reasonOf } from '@/lib/rizin/library';
import { toast } from '@/lib/toast';
import { downloadBytes } from '@/lib/utils/download';

export const searchKinds = { hex: 'Hex', string: 'Text', int: 'Int', float: 'Float' } as const;

export interface ByteQuery {
  text: string;
  kind: keyof typeof searchKinds;
  encoding: TextEncoding;
  caseInsensitive: boolean;
  intWidth: 1 | 2 | 4 | 8;
  floatWidth: 32 | 64;
  bigEndian: boolean;
  alignment: number;
  reverse: boolean;
}

const FIRST: ByteQuery = {
  text: '', kind: 'string', encoding: 'ascii', caseInsensitive: false, intWidth: 4, floatWidth: 32, bigEndian: false, alignment: 1, reverse: false,
};

export interface ByteMatches {
  // the hits of one page in the order of the search, and how many there are in the file.
  offsets: number[];
  count: number;
  page: number;
  length: number;
  // the one that is shown.
  index: number;
}

export function useByteSearch(rizin: RizinInstance, name: string | null, show: (offset: number) => void) {
  const [query, setQuery] = useKept<ByteQuery>(name, FIRST);
  const [matches, setMatches] = useState<ByteMatches | null>(null);
  // the bytes that were looked at so far. null when nothing is searched.
  const [done, setDone] = useState<number | null>(null);
  const asked = useRef<AbortController | null>(null);
  useEffect(() => () => asked.current?.abort(), []);

  const act = useSteady({
    reset: () => {
      asked.current?.abort();
      asked.current = null;
      setDone(null);
      setMatches(null);
    },
    change: (part: Partial<ByteQuery>) => {
      setQuery({ ...query, ...part });
      act.reset();
    },
    find: async (page = 0) => {
      const { alignment, reverse } = query;
      const pattern = bytePattern(query);
      if (!pattern) {
        toast.error('Enter a valid pattern for this encoding or numeric width.');
        return setMatches(null);
      }
      asked.current?.abort();
      const question = asked.current = new AbortController();
      setDone(0);
      try {
        const { matches: offsets, count } = await rizin.searchPage(pattern.needle, pattern.caseInsensitive, {
          alignment, reverse, mask: pattern.mask, encoding: pattern.encoding, page,
        }, question.signal, bytes => { if (asked.current === question) setDone(bytes); });
        if (asked.current !== question) return;
        const length = Math.max(1, pattern.needle.length);
        setMatches({ offsets, count, page, length, index: 0 });
        rizin.markHits(offsets);
        if (offsets.length) show(offsets[0]);
      } catch (error) {
        // a failure is not the same as no matches.
        if (asked.current !== question || question.signal.aborted) return;
        setMatches(null);
        toast.error('Search failed', { description: reasonOf(error) });
      } finally {
        if (asked.current === question) setDone(null);
      }
    },
    // other bytes, whoever changed them, have other matches. a search on its way begins again.
    renew: () => {
      if (done === null) act.reset();
      else void act.find();
    },
    step: (by: 1 | -1) => {
      if (!matches?.offsets.length) return;
      const { offsets } = matches;
      const index = (matches.index + by + offsets.length) % offsets.length;
      setMatches({ ...matches, index });
      show(offsets[index]);
    },
    save: () => {
      if (!matches) return;
      const { offsets, page, count } = matches;
      const { alignment, reverse } = query;
      downloadBytes(new TextEncoder().encode(JSON.stringify({
        offsets, page: page + 1, pageSize: PAGE_HITS, count, alignment, reverse, addressSpace: 'file',
      })), 'matches.json');
    },
  });
  useEffect(() => act.renew(), [rizin.imageRevision, act]);
  return useMemo(() => ({ query, matches, done, act }), [query, matches, done, act]);
}

export type ByteSearch = ReturnType<typeof useByteSearch>;
