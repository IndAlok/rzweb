import { useEffect, useRef } from 'react';
import { nextPane } from '@/lib/panes';
import { codeCommand, findKey, historyKey, pageCommand, typesSymbol, undoKey, viewDigit, type CodeCommand, type PageCommand } from '@/lib/shortcuts';
import { VIEWS } from '@/lib/views';
import { useUIStore, type ActivePanel } from '@/stores';

interface Commands {
  page: Record<PageCommand, () => void>;
  view: (id: ActivePanel) => void;
  step: (by: -1 | 1) => void;
  // outside a field.
  undo: () => void;
  // false when the view has nothing to search in.
  find: () => boolean;
  // single letters in a view of code, which can be the one in the second pane.
  code: (command: CodeCommand, beside: boolean) => void;
}

// a dialog is about something else, so the page behind it stays as it is.
const covered = () => document.querySelector('[role=dialog][data-state=open], [role=alertdialog]') !== null;
const asked = () => document.querySelector('[data-question], [role=alertdialog]') !== null;

export function useKeyboardShortcuts(commands: Commands) {
  const latest = useRef(commands);
  latest.current = commands;

  useEffect(() => {
    // before a terminal or an editor can take them.
    const first = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const command = pageCommand(event);
      const digit = viewDigit(event);
      if (command) {
        // the script editor has its own meaning for these, and the name of a script for the first.
        if (command === 'save' && target?.closest?.('[data-saves]')) return;
        const editor = target?.closest?.('.cm-editor');
        if (editor && (command === 'save' || command === 'inspector' || command === 'shortcuts')) return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat && (command === 'settings' || command === 'shortcuts' ? !asked() : !covered())) latest.current.page[command]();
      } else if (digit && !target?.isContentEditable && !typesSymbol(event)) {
        event.preventDefault();
        event.stopPropagation();
        const view = VIEWS.find(view => view.digit === digit);
        if (view && !covered()) latest.current.view(view.id);
      }
    };
    // after the part that has the focus.
    const last = (event: KeyboardEvent) => {
      const target = event.target as Element | null;
      if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && /^Arrow(Left|Right)$/.test(event.key)) {
        const history = event.defaultPrevented ? null : historyKey(event);
        if (history) event.preventDefault();
        if (history === 'go') latest.current.step(event.key === 'ArrowLeft' ? -1 : 1);
        return;
      }
      if (event.defaultPrevented) return;
      if (event.key === 'F6' && !event.ctrlKey && !event.altKey && !event.metaKey) {
        if (nextPane(event.shiftKey ? -1 : 1)) event.preventDefault();
        return;
      }
      // the browser would go to the last field and take back what was typed there.
      if (undoKey(event)) {
        if (historyKey(event, false) === 'go') {
          event.preventDefault();
          latest.current.undo();
        }
        return;
      }
      if (findKey(event)) {
        if (!covered() && !target?.closest?.('.xterm, .cm-editor') && latest.current.find()) event.preventDefault();
        return;
      }
      // with nothing focused, the keys are for the view.
      const beside = target?.closest?.<HTMLElement>('[data-beside]')?.dataset.beside;
      if (!beside && target !== document.body && !target?.closest?.('main')) return;
      const command = codeCommand(event, (beside ?? useUIStore.getState().currentView) as ActivePanel);
      if (!command) return;
      event.preventDefault();
      latest.current.code(command, !!beside);
    };
    document.addEventListener('keydown', first, true);
    window.addEventListener('keydown', last);
    return () => {
      document.removeEventListener('keydown', first, true);
      window.removeEventListener('keydown', last);
    };
  }, []);
}
