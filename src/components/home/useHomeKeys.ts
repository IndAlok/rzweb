import { useEffect, useRef } from 'react';
import { nextPane } from '@/lib/panes';
import { pageCommand } from '@/lib/shortcuts';

const HERE = ['search', 'open', 'settings', 'shortcuts'] as const;

// the keys of the workspace that mean something here too.
export function useHomeKeys(run: (command: (typeof HERE)[number]) => void) {
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const command = pageCommand(event);
      const wanted = HERE.find(name => name === command);
      if (wanted) {
        event.preventDefault();
        if (!event.repeat && !document.querySelector('[role=dialog][data-state=open], [role=alertdialog]')) latest.current(wanted);
      } else if (event.key === 'F6' && !event.ctrlKey && !event.altKey && !event.metaKey && nextPane(event.shiftKey ? -1 : 1)) event.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
