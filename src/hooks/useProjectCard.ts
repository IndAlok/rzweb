import { useEffect, useRef } from 'react';
import { whenIdle } from '@/lib/idle';
import { saveCard } from '@/lib/rizin/contextStore';
import { analyzedCard } from '@/lib/rizin/projectCard';

type Contents = Parameters<typeof analyzedCard>[1];

interface Open extends Contents {
  // nothing for a private file. the library never has it.
  id: string | undefined;
  // nothing until the analysis is done.
  bytes: Uint8Array | Blob | null;
  // what the engine calls the file, for formats whose first bytes say little.
  engineFormat: string[];
}

// describes the open project for the library, when the page has nothing else to do. nobody misses a card that is not saved.
export function useProjectCard(open: Open) {
  const { id, bytes, sections, functions, strings } = open;
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => { if (id) saveCard(id, { opened: Date.now() }).catch(() => undefined); }, [id]);
  useEffect(() => {
    if (!id || !bytes) return;
    const stop = new AbortController();
    const cancel = whenIdle(() => {
      const { engineFormat, ...contents } = latest.current;
      analyzedCard(bytes, contents, stop.signal).then(card => saveCard(id, { ...card, format: card.format ?? engineFormat })).catch(() => undefined);
    }, 5000);
    return () => {
      cancel();
      stop.abort();
    };
    // a new name changes no part of the file.
  }, [id, bytes, sections.length, functions.length, strings.length]);
}
