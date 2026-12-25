import { useEffect, useState } from 'react';
import { LastMessage } from '@/components/ui/Notices';
import { useMedia } from '@/hooks/useMedia';
import { getCachedVersions } from '@/lib/rizin/offlineCache';
import { MEDIUM } from '@/lib/screens';
import { getRizinVersion } from '@/lib/utils/version';
import { RIZIN, SOURCE } from './homeMenus';

const part = 'flex min-h-6 items-center px-3 hover:text-ink hover:underline focus-visible:-outline-offset-2 max-md:min-h-11 max-md:px-4';
const outside = { target: '_blank', rel: 'noopener noreferrer' };

// what just happened, and who is behind the page. without room for a line of its own, a message lies over the lower edge.
export function HomeFoot({ showOffline }: { showOffline: () => void }) {
  const wide = useMedia(MEDIUM);
  const [version, setVersion] = useState('');
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    void getRizinVersion().then(setVersion);
    void getCachedVersions().then(found => setOffline(found.length > 0));
  }, []);
  return (
    <footer className="safe-bottom relative box-content flex min-h-6 shrink-0 flex-wrap items-center border-t border-rule bg-chrome text-xs text-ink-2 max-md:py-2 md:flex-nowrap md:whitespace-nowrap">
      {offline && <button type="button" className={part + ' md:border-r md:border-rule'} title="The app and the engine are stored in this browser" onClick={showOffline}>Offline ready</button>}
      <div className="flex min-w-0 flex-1 items-center gap-2 px-3 max-md:fixed max-md:inset-x-0 max-md:bottom-[env(safe-area-inset-bottom,0px)] max-md:z-40 max-md:px-0">
        <LastMessage look={wide ? 'line' : 'box'} />
      </div>
      <a className={part + ' max-md:order-first max-md:w-full'} href="https://www.simafri.com/en/" {...outside}>Hosting sponsored by Simafri (managed VPS)</a>
      <a className={part + ' md:border-l md:border-rule md:font-mono'} href={RIZIN} {...outside} translate="no" title={version && 'Rizin ' + version}>rizin {version.replace(/ \([^)]*\)$/, '')}</a>
      <a className={part + ' md:border-l md:border-rule'} href={SOURCE} {...outside} title="RzWeb on GitHub">Source</a>
    </footer>
  );
}
