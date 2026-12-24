import { useEffect, useRef } from 'react';
import { useHotkeys } from 'react-hotkeys-hook';
import { nextPane } from '@/lib/panes';
import { codeCommand, historyKey, typesSymbol, type CodeCommand } from '@/lib/shortcuts';
import { VIEWS } from '@/lib/views';
import { useSettingsStore, useUIStore } from '@/stores';
import type { Navigation } from './useNavigation';

const CAPTURE = {
  enableOnFormTags: true,
  enableOnContentEditable: true,
  preventDefault: true,
  eventListenerOptions: { capture: true },
};

interface Commands {
  navigation: Navigation;
  open: () => void;
  save: () => void;
  inspector: () => void;
  drawer: () => void;
  workspace: () => void;
  // single letters in a view of code.
  code: (command: CodeCommand) => void;
}

const inEditor = (event: KeyboardEvent) => !!(event.target as Element | null)?.closest?.('.cm-editor');

export function useKeyboardShortcuts(commands: Commands) {
  const latest = useRef(commands);
  latest.current = commands;
  const { navigation } = commands;

  // a dialog is about something else, so the page behind it stays as it is.
  const page = (keys: string, run: (act: Commands) => void, leave?: (event: KeyboardEvent) => boolean) => ({
    keys,
    run: (event: KeyboardEvent) => {
      event.stopPropagation();
      if (!document.querySelector('[role=dialog][data-state=open], [role=alertdialog]')) run(latest.current);
    },
    options: { ...CAPTURE, ignoreEventWhen: leave },
  });
  const open = page('mod+o', act => act.open());
  // the script editor saves its script.
  const save = page('mod+s', act => act.save(), inEditor);
  const inspector = page('mod+i', act => act.inspector(), inEditor);
  const drawer = page('ctrl+backquote', act => act.drawer());
  const workspace = page('mod+shift+f', act => act.workspace());
  const sidebar = page('mod+b', () => useSettingsStore.getState().toggleSidebar());
  useHotkeys(open.keys, open.run, open.options);
  useHotkeys(save.keys, save.run, save.options);
  useHotkeys(inspector.keys, inspector.run, inspector.options);
  useHotkeys(drawer.keys, drawer.run, drawer.options);
  useHotkeys(workspace.keys, workspace.run, workspace.options);
  useHotkeys(sidebar.keys, sidebar.run, sidebar.options);

  const search = page('mod+k', () => {
    const ui = useUIStore.getState();
    if (ui.commandPaletteOpen) ui.closePalette();
    else ui.openPalette();
  });
  useHotkeys(search.keys, search.run, search.options);
  useHotkeys('mod+comma', event => {
    event.stopPropagation();
    useUIStore.getState().setSettingsDialogOpen(true);
  }, CAPTURE);
  useHotkeys('mod+slash', event => {
    event.stopPropagation();
    useUIStore.getState().setShortcutsDialogOpen(true);
    // the script editor makes comments with it.
  }, { ...CAPTURE, enableOnContentEditable: false });

  useHotkeys(
    'alt+1,alt+2,alt+3,alt+4,alt+5,alt+6,alt+7,alt+8,alt+9',
    (event, handler) => {
      event.stopPropagation();
      const view = VIEWS.find(({ digit }) => String(digit) === handler.keys?.[0]);
      if (view) navigation.openView(view.id);
    },
    { ...CAPTURE, enableOnContentEditable: false, ignoreEventWhen: event => typesSymbol(event) },
    [navigation]
  );

  // the field with the cursor gets the key first.
  useHotkeys(
    'alt+left,alt+right',
    event => {
      if (historyKey(event) === 'go') navigation.step(event.key === 'ArrowLeft' ? -1 : 1);
    },
    { enableOnFormTags: true, enableOnContentEditable: true, preventDefault: event => historyKey(event) !== null },
    [navigation]
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === 'F6' && !event.ctrlKey && !event.altKey && !event.metaKey) {
        if (nextPane(event.shiftKey ? -1 : 1)) event.preventDefault();
        return;
      }
      const target = event.target as Element | null;
      // with nothing focused, the keys are for the view.
      if (target !== document.body && !target?.closest?.('main')) return;
      const command = codeCommand(event, useUIStore.getState().currentView);
      if (!command) return;
      event.preventDefault();
      latest.current.code(command);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
