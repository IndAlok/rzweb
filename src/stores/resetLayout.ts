import { useSettingsStore } from './settingsStore';
import { useTabStore } from './tabStore';

// the docks and the panes of the open tab, as a new tab in a new browser shows them.
export function resetLayout() {
  useSettingsStore.getState().resetDocks();
  const { activeTabId, setCompanion, sizeCompanion } = useTabStore.getState();
  if (!activeTabId) return;
  setCompanion(activeTabId, 'none');
  sizeCompanion(activeTabId, undefined);
}
