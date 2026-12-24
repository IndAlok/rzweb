import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { clearAnalysisCache, computeFileHash, getCacheStats, listContexts, removeCachedAnalysis, type CacheStats } from '@/lib/rizin';
import { plainText } from '@/lib/utils/format';
import { useTabStore } from '@/stores';
import { Button } from './Button';
import { cacheQuestion } from './cacheQuestion';

export function LegacyCache() {
  const file = useTabStore((state) => state.tabs.find((tab) => tab.id === state.activeTabId)?.file);
  const [stats, setStats] = useState<CacheStats | null>(null);
  const [fileHash, setFileHash] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const current = stats?.entries.find((entry) => entry.hash === fileHash);

  useEffect(() => {
    let active = true;
    void getCacheStats().then(async (found) => {
      const same = file && found.entries.some((entry) => entry.fileSize === file.size);
      const hash = !same ? null : file.data instanceof Uint8Array ? await computeFileHash(file.data) : file.artifactHash ?? null;
      if (!active) return;
      setStats(found);
      setFileHash(hash);
    });
    return () => { active = false; };
  }, [file]);

  async function clear(entries: CacheStats['entries'], remove: () => Promise<void>) {
    setBusy(true);
    try {
      const projects = await listContexts();
      if (window.confirm(cacheQuestion(entries, new Set(projects.map((project) => project.artifactHash))))) await remove();
    } catch (error) {
      toast.error('Cached analysis not deleted', { description: error instanceof Error ? error.message : String(error) });
    } finally {
      setStats(await getCacheStats());
      setBusy(false);
    }
  }

  return (
    <div className="border-t border-border pt-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-0.5">
          <p className="text-sm font-medium">Legacy analysis cache</p>
          <p role="status" className="text-[10px] text-muted-foreground">
            Clearing this cache keeps saved projects. {!stats ? 'Loading...' : stats.unavailable ? 'The browser could not open it.' :
              `${stats.entryCount} cached ${stats.entryCount === 1 ? 'binary' : 'binaries'} (${(stats.totalBytes / 1024 / 1024).toFixed(1)} MB)`}
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          {file && current && (
            <Button variant="outline" size="sm" disabled={busy} title={'Clear ' + plainText(file.name)}
              onClick={() => void clear([current], () => removeCachedAnalysis(current.hash))}>
              <span className="max-w-40 truncate">Clear {plainText(file.name)}</span>
            </Button>
          )}
          <Button variant="outline" size="sm" className="gap-1.5 text-destructive hover:text-destructive"
            disabled={busy || !stats?.entryCount} onClick={() => stats && void clear(stats.entries, clearAnalysisCache)}>
            <Trash2 className="h-3.5 w-3.5" /> Clear All
          </Button>
        </div>
      </div>
    </div>
  );
}
