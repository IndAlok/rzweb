import { getCacheStats } from './analysisCache';
import { planStorageCleanup, storageReport } from './contextStore';

// what the browser would still store for this site, if it says so.
export async function freeSpace() {
  const { usage, quota } = await navigator.storage?.estimate?.().catch(() => ({})) as StorageEstimate ?? {};
  return usage === undefined || quota === undefined ? Infinity : Math.max(0, quota - usage);
}

// what can go when a write of this size does not fit, in the order of how little is lost.
export async function removableSpace(needed: number) {
  const [report, cache] = await Promise.all([storageReport(), getCacheStats()]);
  // a browser can write a small row twice, first into a journal.
  const { groups, count, reclaim } = planStorageCleanup(report, Math.max(0, report.totalBytes - needed - 2 ** 20));
  return {
    cache,
    projectFiles: new Set(report.projects.map(project => project.artifactHash)),
    unused: { files: report.unused, bytes: report.unused.reduce((sum, file) => sum + file.fileSize, 0) },
    autosaves: { groups, count, bytes: reclaim, all: report.projects.reduce((sum, project) => sum + project.removable, 0) },
  };
}
