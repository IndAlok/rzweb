import { useSettingsStore } from './settingsStore';
import { useTabStore } from './tabStore';

// the sidebar and the panes of the open tab, as a new tab in a new browser shows them.
export function resetLayout() {
  useSettingsStore.getState().resetSidebar();
  const { activeTabId, setCompanion, sizeCompanion } = useTabStore.getState();
  if (!activeTabId) return;
  setCompanion(activeTabId, 'none');
  sizeCompanion(activeTabId, undefined);
}
