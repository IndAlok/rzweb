import { useEffect } from 'react';
import { useListing, type CodeSource } from '@/hooks';
import { follow } from '@/lib/rizin/listing';
import type { Place } from '@/lib/rizin/navigation';
import { CodeView } from './CodeView';
import type { DisassemblyViewProps } from './DisassemblyView';

interface PinnedCodeProps extends Omit<DisassemblyViewProps, 'lines' | 'address' | 'jump' | 'onSelect' | 'onNavigate' | 'className'> {
  source: CodeSource;
  place: Place;
  go: (place: Place, byKey?: boolean) => void;
}

// code in the second pane that stays while the main view moves on.
export function PinnedCode({ source, place, go, ...rows }: PinnedCodeProps) {
  const code = useListing(source, 'disasm', place.address, place.listing, true, false);
  const { target, lines } = code;
  useEffect(() => {
    if (target && target !== place.listing) go({ ...place, listing: target }, true);
  }, [place, target, go]);
  return <CodeView code={code} address={place.address} jump={place} {...rows}
    onSelect={(address, byKey) => go({ ...place, address }, byKey)}
    onNavigate={address => go({ ...place, address, listing: follow(address, source.functions, target, lines) })}
    onPage={address => go({ ...place, address, listing: { address, linear: true } })} />;
}
