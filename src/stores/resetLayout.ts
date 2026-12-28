import { useSettingsStore } from './settingsStore';
import { useTabStore } from './tabStore';

export function resetLayout() {
  useSettingsStore.getState().resetDocks();
  const { activeTabId, setCompanion, sizeCompanion } = useTabStore.getState();
  if (!activeTabId) return;
  setCompanion(activeTabId, 'none');
  sizeCompanion(activeTabId, undefined);
}
