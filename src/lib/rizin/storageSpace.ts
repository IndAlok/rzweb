import { formatSize } from '@/lib/utils/format';
import { getCacheStats } from './analysisCache';
import { planStorageCleanup, storageReport } from './contextStore';

export async function freeSpace() {
  const { usage, quota } = await navigator.storage?.estimate?.().catch(() => ({})) as StorageEstimate ?? {};
  return usage === undefined || quota === undefined ? Infinity : Math.max(0, quota - usage);
}

// skip reading a large file that cannot be stored.
export async function requireRoom(name: string, size: number) {
  const free = await freeSpace();
  if (size > free) throw new Error(`There is no room for ${name} in this browser. It has ${formatSize(size)}, and this site can store ${formatSize(free)} more. `
    + 'Free space under Project storage on the home page, then try again.');
}

// ordered by how little is lost.
export async function removableSpace(needed: number) {
  const [report, cache] = await Promise.all([storageReport(), getCacheStats()]);
  // browsers may journal small rows, writing them twice.
  const { groups, count, reclaim } = planStorageCleanup(report, Math.max(0, report.totalBytes - needed - 2 ** 20));
  return {
    cache,
    projectFiles: new Set(report.projects.map(project => project.artifactHash)),
    unused: { files: report.unused, bytes: report.unused.reduce((sum, file) => sum + file.fileSize, 0) },
    autosaves: { groups, count, bytes: reclaim, all: report.projects.reduce((sum, project) => sum + project.removable, 0) },
  };
}
