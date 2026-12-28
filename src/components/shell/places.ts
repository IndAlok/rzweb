import { address64 } from '@/lib/rizin/mappedPage';
import type { Address } from '@/lib/rizin/analysisModel';
import type { Place, Trail } from '@/lib/rizin/navigation';
import type { View } from '@/lib/views';
import { distance } from '../../../mcp/src/locationPath';

export interface NamedPlace {
  index: number;
  name: string;
  where: string;
}

function describe({ view, address, listing, offset }: Place, names: ReadonlyMap<Address, string>, views: readonly View[]) {
  const at = address64(address) ?? 'Invalid address';
  const fn = view !== 'hex' && listing.linear === false ? names.get(listing.address) : undefined;
  const title = view === 'disasm' ? '' : views.find(({ id }) => id === view)?.title ?? '';
  return {
    name: view === 'hex' ? 'file:0x' + offset.toString(16) : fn ? fn + distance(listing.address, address) : at,
    where: [fn && at, title].filter(Boolean).join(' '),
  };
}

export function recentPlaces({ places, index: current }: Trail, names: ReadonlyMap<Address, string>, views: readonly View[]): NamedPlace[] {
  const key = ({ name, where }: Pick<NamedPlace, 'name' | 'where'>) => name + '\n' + where;
  const here = places[current] && key(describe(places[current], names, views));
  const recent = new Map<string, NamedPlace>();
  for (let index = places.length - 1; index >= 0; index--) {
    const place = describe(places[index], names, views);
    if (key(place) !== here && !recent.has(key(place))) recent.set(key(place), { index, ...place });
  }
  return [...recent.values()];
}
