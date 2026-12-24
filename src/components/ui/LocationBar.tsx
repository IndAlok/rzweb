import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Star } from 'lucide-react';
import { toast } from 'sonner';
import type { Bookmark, Navigation } from '@/hooks';
import type { RizinInstance } from '@/lib/rizin';
import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import { address64 } from '@/lib/rizin/mappedPage';
import { neighbour, parseLocation, type Located, type Place, type Trail } from '@/lib/rizin/navigation';
import type { View } from '@/lib/views';
import { MappedView } from '../views/MappedView';
import { distance } from '../../../mcp/src/locationPath';

const hex = (n: number | string) => address64(n) ?? 'Invalid address';

export function LocationBar({
  instance,
  address,
  trail,
  names,
  views,
  navigation,
  marks,
  setBookmark,
  locate,
  open,
  inspect,
  mappedAddress,
}: {
  instance: RizinInstance;
  address: Address;
  trail: Trail;
  // the functions by their start.
  names: ReadonlyMap<Address, string>;
  views: readonly View[];
  navigation: Navigation;
  marks: Bookmark[];
  setBookmark: (address: Address, name: string | null) => Promise<void>;
  locate: (text: string) => Promise<Located>;
  open: (place: Located) => void;
  mappedAddress: string | null;
  inspect: (address: string | null) => void;
}) {
  const [input, setInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [looking, setLooking] = useState(false);
  // the text that is looked up. its answer is late when something else was typed or opened.
  const lookup = useRef<AbortController | null>(null);
  useEffect(() => () => lookup.current?.abort(), [address, instance]);

  const find = async (done: (place: Located) => void) => {
    const asked = lookup.current = new AbortController();
    setLooking(true);
    try {
      const place = await locate(input);
      if (asked.signal.aborted) return;
      setInput('');
      done(place);
    } catch (error) {
      if (!asked.signal.aborted) toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      if (lookup.current === asked) setLooking(false);
    }
  };

  const marked = (at: Address) => marks.some((mark) => address64(mark.address) === address64(at));
  const toggle = async (at: Address) => {
    const name = marked(at) ? null : window.prompt('Bookmark name', hex(at))?.trim();
    if (!marked(at) && !name) return;
    setSaving(true);
    try {
      await setBookmark(at, name ?? null);
    } catch (error) {
      toast.error(String(error));
    } finally {
      setSaving(false);
    }
  };

  const label = ({ view, address: at, listing, offset }: Place) => {
    const name = listing.linear === false ? names.get(listing.address) : undefined;
    const where = view === 'hex' ? 'file:0x' + offset.toString(16) : name ? `${name}${distance(listing.address, at)} · ${hex(at)}` : hex(at);
    return view === 'disasm' ? where : where + ' · ' + views.find(({ id }) => id === view)!.title;
  };
  // each one once, the last one first.
  const recent = [...new Map(trail.places.map((place, index) => [label(place), index]))].sort(([, a], [, b]) => b - a);

  return (
    <>
      {mappedAddress && (
        <MappedView
          key={mappedAddress}
          instance={instance}
          start={mappedAddress}
          close={() => inspect(null)}
          showFile={(offset) => {
            inspect(null);
            navigation.openFile(offset);
          }}
          bookmark={(exact) => {
            const target = parseLocation(exact) ?? exact;
            return (
              <button type="button" disabled={saving} onClick={() => void toggle(target)}>
                {marked(target) ? 'Remove bookmark' : 'Bookmark mapped address'}
              </button>
            );
          }}
        />
      )}
      <form
        className="contents text-xs md:flex md:flex-wrap md:items-center md:gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void find(open);
        }}
      >
        <button
          type="button"
          title="Previous address"
          className="disabled:opacity-30"
          disabled={neighbour(trail, -1) === null}
          onClick={() => navigation.step(-1)}
        >
          <ArrowLeft size={14} />
        </button>
        <button
          type="button"
          title="Next address"
          className="disabled:opacity-30"
          disabled={neighbour(trail, 1) === null}
          onClick={() => navigation.step(1)}
        >
          <ArrowRight size={14} />
        </button>
        <input
          aria-label="Go to virtual address"
          title="An address, a name, either one plus or minus a number, or file: and an offset"
          aria-busy={looking}
          placeholder={hex(address)}
          className="w-40 rounded border bg-background px-1 font-mono placeholder:text-foreground"
          value={input}
          onChange={(e) => {
            lookup.current?.abort();
            setInput(e.target.value);
          }}
        />
        <button
          type="button"
          title={marked(address) ? 'Remove bookmark' : 'Bookmark address'}
          aria-pressed={marked(address)}
          disabled={saving}
          onClick={() => void toggle(address)}
        >
          <Star size={14} fill={marked(address) ? 'currentColor' : 'none'} />
        </button>
        <button
          type="button"
          title="Inspect mapped bytes"
          onClick={() => {
            if (!input.trim()) return inspect(address64(address));
            void find((place) => {
              if ('shared' in place) open(place);
              else if (place.address !== undefined) inspect(address64(place.address));
              else toast.error('This byte of the file is not at one address in memory.');
            });
          }}
        >
          Bytes
        </button>
        <select
          aria-label="Bookmarks and recent locations"
          className="max-w-32 rounded border bg-background"
          value=""
          onChange={(e) => {
            const [kind, value] = e.target.value.split('/');
            const target = addressValue(value);
            if (kind === 'recent') navigation.move(Number(value));
            else if (kind === 'mark' && target != null) open({ address: target });
          }}
        >
          <option value="">Locations</option>
          <optgroup label="Bookmarks">
            {marks.map((m) => (
              <option key={m.address} value={'mark/' + m.address}>
                {m.name} · {hex(m.address)}
              </option>
            ))}
          </optgroup>
          <optgroup label="Recent">
            {recent.map(([name, index]) => (
              <option key={index} value={'recent/' + index}>
                {name}
              </option>
            ))}
          </optgroup>
        </select>
      </form>
    </>
  );
}
