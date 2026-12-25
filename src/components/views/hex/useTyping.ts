import { useEffect, useRef, useState } from 'react';
import { useSteady } from '@/hooks';
import type { HexPart } from '@/lib/hex/shape';
import { halfWidth } from '../../../../mcp/src/location';
import { hexOf } from '@/lib/hex/text';

// typed over the bytes at an offset, not written yet.
export interface Typing {
  at: number;
  part: HexPart;
  text: string;
}

// one field goes over the bytes while they are typed. write gets the hex digits, and the byte to go on with.
export function useTyping({ writable, size, write }: { writable: boolean; size: number; write: (offset: number, hex: string, next?: number) => void }) {
  const [typing, setTyped] = useState<Typing | null>(null);
  const latest = useRef<Typing | null>(null);
  const set = (next: Typing | null) => {
    latest.current = next;
    setTyped(next);
  };
  const act = useSteady({
    open: (at: number, part: HexPart, text = '') => set({ at, part, text }),
    cancel: () => set(null),
    change: (text: string) => {
      const edit = latest.current;
      if (!edit) return;
      if (edit.part === 'text') return set({ ...edit, text });
      const digits = halfWidth(text).replace(/[^0-9a-f]/gi, '');
      if (digits.length < 3) return set({ ...edit, text: digits });
      if (edit.at + 1 >= size) return;
      // the third digit is the first one of the next byte.
      set({ at: edit.at + 1, part: 'bytes', text: digits.slice(2, 4) });
      write(edit.at, digits.slice(0, 2), edit.at + 1);
    },
    commit: (advance = false) => {
      // the blur of the closing field finds nothing left to write.
      const edit = latest.current;
      set(null);
      if (!edit?.text) return;
      const hex = edit.part === 'bytes' ? edit.text : hexOf(new TextEncoder().encode(edit.text));
      write(edit.at, hex, advance ? Math.min(edit.at + Math.ceil(hex.length / 2), size - 1) : undefined);
    },
  });
  // locking drops what was not written yet.
  useEffect(() => { if (!writable) act.cancel(); }, [writable, act]);
  return { typing, ...act };
}
