import { useSettingsStore, useTabStore, useUIStore } from '@/stores';
import { noted } from './failures';

export { noteFailure } from './failures';

const megabytes = (bytes = 0) => Math.round(bytes / 2 ** 20);

// what the page knows for a problem report. details adds everything that tells something about the opened files.
export async function problemReport(details: boolean) {
  const { analysisDepth, noAnalysis, ioCache, maxOutputSizeMb } = useSettingsStore.getState();
  const { tabs, activeTabId } = useTabStore.getState();
  const file = tabs.find(tab => tab.id === activeTabId)?.file;
  const space = await navigator.storage?.estimate?.().catch(() => undefined);
  return {
    at: new Date().toISOString(),
    // the hash in the file name tells the build.
    build: new URL(import.meta.url).pathname.split('/').pop(),
    engine: { version: import.meta.env.VITE_RIZIN_VERSION ?? 'unpinned', manifest: import.meta.env.VITE_RIZIN_MANIFEST_SHA256 },
    browser: navigator.userAgent,
    page: {
      isolated: globalThis.crossOriginIsolated ?? false, sharedMemory: 'SharedArrayBuffer' in globalThis,
      installed: Boolean(navigator.serviceWorker?.controller),
    },
    storage: space && { usedMiB: megabytes(space.usage), limitMiB: megabytes(space.quota) },
    settings: { analysisDepth, noAnalysis, ioCache, maxOutputSizeMb },
    openFiles: tabs.length,
    failures: noted().map(({ message, ...failure }) => details ? { ...failure, message } : failure),
    open: details && file ? { file: file.name, bytes: file.size, address: useUIStore.getState().currentAddress } : undefined,
  };
}
