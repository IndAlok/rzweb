import { expect, it } from 'vitest';
import { VIEWS } from '@/lib/views';
import type { Place } from '@/lib/rizin/navigation';
import { recentPlaces } from '../places';

const place = (change: Partial<Place>): Place => ({ view: 'disasm', address: 0x1000, listing: { address: 0x1000 }, offset: 0, filter: '', ...change });

it('names each place once with the last visit first', () => {
  const names = new Map<string | number, string>([[0x1000, 'main']]);
  const places = [
    place({ listing: { address: 0x1000, linear: false } }),
    place({ address: 0x1007, listing: { address: 0x1000, linear: false } }),
    place({ view: 'hex', offset: 0x40 }),
    place({ view: 'graph', listing: { address: 0x1000, linear: false } }),
    place({ address: 0x5000, listing: { address: 0x5000, linear: true } }),
    place({ address: '18446744073709551615', listing: { address: 0 } }),
    place({ listing: { address: 0x1000, linear: false } }),
  ];
  const all = recentPlaces({ places, index: 4 }, names, VIEWS);
  expect(all.map(({ name }) => name)).not.toContain('0x5000');
  expect(all[0]).toEqual({ index: 6, name: 'main', where: '0x1000' });
  expect(recentPlaces({ places, index: 6 }, names, VIEWS)).toEqual([
    { index: 5, name: '0xffffffffffffffff', where: '' },
    { index: 4, name: '0x5000', where: '' },
    { index: 3, name: 'main', where: '0x1000 Graph' },
    { index: 2, name: 'file:0x40', where: 'Hex' },
    { index: 1, name: 'main+0x7', where: '0x1007' },
  ]);
  expect(recentPlaces({ places: [], index: -1 }, names, VIEWS)).toEqual([]);
});
