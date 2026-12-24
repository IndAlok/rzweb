import { useHotkeys } from 'react-hotkeys-hook';
import { useSettingsStore, useUIStore } from '@/stores';
import { historyKey, typesSymbol } from '@/lib/shortcuts';
import { VIEWS } from '@/lib/views';
import type { Navigation } from './useNavigation';

const CAPTURE = {
  enableOnFormTags: true,
  preventDefault: true,
  eventListenerOptions: { capture: true },
};

export function useKeyboardShortcuts(navigation: Navigation) {
  useHotkeys(
    'mod+k',
    (e) => {
      e.stopPropagation();
      const ui = useUIStore.getState();
      ui.setCommandPaletteOpen(!ui.commandPaletteOpen);
    },
    CAPTURE
  );

  useHotkeys(
    'mod+b',
    (e) => {
      e.stopPropagation();
      useSettingsStore.getState().toggleSidebar();
    },
    CAPTURE
  );

  useHotkeys(
    'mod+comma',
    (e) => {
      e.stopPropagation();
      useUIStore.getState().setSettingsDialogOpen(true);
    },
    CAPTURE
  );

  useHotkeys(
    'mod+slash',
    (e) => {
      e.stopPropagation();
      useUIStore.getState().setShortcutsDialogOpen(true);
    },
    CAPTURE
  );

  useHotkeys(
    'alt+1,alt+2,alt+3,alt+4,alt+5,alt+6,alt+7,alt+8,alt+9',
    (e, handler) => {
      e.stopPropagation();
      const view = VIEWS.find(({ digit }) => String(digit) === handler.keys?.[0]);
      if (view) navigation.openView(view.id);
    },
    { ...CAPTURE, ignoreEventWhen: (event) => typesSymbol(event) },
    [navigation]
  );

  // the field with the cursor gets the key first.
  useHotkeys(
    'alt+left,alt+right',
    (e) => {
      if (historyKey(e) === 'go') navigation.step(e.key === 'ArrowLeft' ? -1 : 1);
    },
    { enableOnFormTags: true, enableOnContentEditable: true, preventDefault: (e) => historyKey(e) !== null },
    [navigation]
  );
}
