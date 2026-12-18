import { useCallback, useEffect, useRef, useState } from 'react';
import { useStorageRefused } from '@/hooks/useStorageRefused';
import { noteShown } from '@/lib/failures';
import type { RzwebContext } from '@/lib/context/types';
import { listContexts, readCards, takeEarlier, type ProjectCard } from '@/lib/rizin/contextList';
import { reasonOf } from '@/lib/rizin/projectInfo';

const SLOW = 'Saved projects are not loaded yet. The browser is waiting for their storage. Close other RzWeb windows if this goes on.';

export function useLibrary() {
  const [projects, setProjects] = useState<RzwebContext[]>();
  const [cards, setCards] = useState(() => new Map<string, ProjectCard>());
  const [problem, setProblem] = useState('');
  const [missing, setMissing] = useState('');
  const refused = useStorageRefused();
  const requests = useRef(0);
  const latest = useRef(0);

  const refresh = useCallback(() => {
    // a browser can leave a storage request unanswered.
    const slow = setTimeout(setProblem, 4000, SLOW);
    requests.current++;
    const own = ++latest.current;
    void takeEarlier().then(left => Promise.all([left, listContexts(), readCards()])).then(([left, rows, known]) => {
      if (own !== latest.current) return;
      setMissing(left);
      setProjects(rows);
      setCards(known);
      setProblem('');
    }, error => {
      noteShown('library', error);
      setProblem('Saved projects could not be loaded. ' + reasonOf(error));
    }).finally(() => {
      clearTimeout(slow);
      requests.current--;
    });
  }, []);

  useEffect(() => {
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);
  // the other window holding storage or analyzing can close at any time.
  const elsewhere = projects?.some(({ job }) => job === 'analyzing');
  useEffect(() => {
    if (!problem && !elsewhere || refused) return;
    const timer = setInterval(() => { if (!requests.current) refresh(); }, 3000);
    return () => clearInterval(timer);
  }, [problem, elsewhere, refused, refresh]);

  useEffect(() => {
    if (!projects?.length) return;
    const stop = new AbortController();
    void import('@/lib/rizin/projectCard').then(({ completeCards }) =>
      completeCards(projects, cards, (id, card) => setCards(before => new Map(before).set(id, card)), stop.signal));
    return () => stop.abort();
    // a finished card changes the list of them, and the next one is already being made.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects]);

  return { projects, cards, problem: refused ? '' : problem || missing, refused, refresh };
}
