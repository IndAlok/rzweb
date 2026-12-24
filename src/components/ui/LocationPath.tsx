import { Fragment, useRef } from 'react';
import { ChevronRight } from 'lucide-react';
import { useEngineData, type Navigation } from '@/hooks';
import type { RizinInstance } from '@/lib/rizin';
import type { Address } from '@/lib/rizin/analysisModel';
import { address64 } from '@/lib/rizin/mappedPage';
import { cn } from '@/lib/utils';
import { locationPath, type PathPart } from '../../../mcp/src/locationPath';

export function LocationPath({ instance, address, revision, links, navigation }: {
  instance: RizinInstance;
  address: Address;
  revision: number;
  links: Parameters<typeof locationPath>[2];
  navigation: Navigation;
}) {
  const { value, error } = useEngineData(instance, address, revision,
    async rz => locationPath(address, await rz.describeAddress(address), links));
  // the last path stays for a moment, or it would flicker with every step.
  const last = useRef<PathPart[]>([]);
  if (value) last.current = value;
  // its width never depends on the names, or the page would move with every step.
  return (
    <nav aria-label="Location" className={cn('flex min-w-0 grow basis-48 items-center gap-1', !value && !error && 'invisible transition-[visibility] delay-200')}>
      <button type="button" className="max-w-40 truncate hover:underline" title="Start of the file" onClick={() => navigation.openFile(0)}>
        {instance.currentFile!.name}
      </button>
      {error && <span role="status" title={error} className="truncate">Section and function not read: {error}</span>}
      {!error && last.current.map(({ name, address: at }, index) => (
        <Fragment key={index}>
          <ChevronRight className="h-3 w-3 shrink-0" />
          <button type="button" className={cn('truncate text-primary hover:underline', name.length < 12 && 'shrink-0')} title={address64(at)!} onClick={() => navigation.openCode(at)}>
            {name}
          </button>
        </Fragment>
      ))}
    </nav>
  );
}
