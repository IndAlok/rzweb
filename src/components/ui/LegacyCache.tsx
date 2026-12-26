import { useEffect, useState } from 'react';
import { confirmed } from '@/lib/ask';
import { toast } from '@/lib/toast';
import { clearAnalysisCache, computeFileHash, getCacheStats, listContexts, removeCachedAnalysis, type CacheStats } from '@/lib/rizin';
import { plainText } from '@/lib/utils/format';
import { useTabStore } from '@/stores';
import { Button } from './Button';
import { SettingRow } from './SettingRow';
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
      const { title, text } = cacheQuestion(entries, new Set(projects.map((project) => project.artifactHash)));
      if (await confirmed(title, { accept: 'Delete', danger: true, text })) await remove();
    } catch (error) {
      toast.error('Cached analysis not deleted', { description: error instanceof Error ? error.message : String(error) });
    } finally {
      setStats(await getCacheStats());
      setBusy(false);
    }
  }

  return (
    <SettingRow label="Analysis cache of earlier versions" hint={<span role="status">
      Clearing this cache keeps saved projects. {!stats ? 'Loading…' : stats.unavailable ? 'The browser could not open it.' :
        `${stats.entryCount} cached ${stats.entryCount === 1 ? 'binary' : 'binaries'} (${(stats.totalBytes / 1024 / 1024).toFixed(1)} MiB)`}
    </span>}>
      <div className="flex shrink-0 flex-wrap justify-end gap-2">
        {file && current && (
          <Button variant="outline" size="sm" disabled={busy} title={'Clear ' + plainText(file.name)}
            onClick={() => void clear([current], () => removeCachedAnalysis(current.hash))}>
            <span className="max-w-40 truncate">Clear {plainText(file.name)}</span>
          </Button>
        )}
        <Button variant="destructive" size="sm" disabled={busy || !stats?.entryCount} onClick={() => stats && void clear(stats.entries, clearAnalysisCache)}>
          Clear all
        </Button>
      </div>
    </SettingRow>
  );
}
