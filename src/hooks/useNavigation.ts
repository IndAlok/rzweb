import { useLayoutEffect, useMemo, type RefObject } from 'react';
import { toast } from '@/lib/toast';
import type { fileLinks } from '../../mcp/src/fileLinks';
import type { RizinInstance } from '@/lib/rizin';
import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import { follow, rowAt, type ListingTarget } from '@/lib/rizin/listing';
import { address64 } from '@/lib/rizin/mappedPage';
import { neighbour, noTrail, stay, visit, type Located, type Place, type Trail } from '@/lib/rizin/navigation';
import { firstView } from '@/lib/views';
import { useSettingsStore, useTabStore, useUIStore, type ActivePanel } from '@/stores';
import type { RzDisasmLine, RzFunction } from '@/types/rizin';

type Links = ReturnType<typeof fileLinks>;

// what the page shows at the moment.
export interface Screen {
  instance: RizinInstance | null;
  target: ListingTarget | null;
  lines: RzDisasmLine[];
  functions: RzFunction[];
  links: Links;
}

const code: readonly string[] = ['disasm', 'decompiler', 'graph'];
const aboutFunction = [...code, 'xrefs', 'callgraph'];

// moves the page. every jump is an entry in the history of its tab, and the engine goes along.
function navigation(
  id: string | null, instance: RizinInstance | null, screen: RefObject<Screen>,
  failed: (instance: RizinInstance, error: unknown) => void,
) {
  const tab = () => useTabStore.getState().tabs.find(entry => entry.id === id);
  const save = (trail: Trail) => { if (id) useTabStore.getState().updateTab(id, { trail }); };
  const here = (): Place => {
    const { currentView: view, currentAddress: address, viewFilter: filter } = useUIStore.getState();
    return { view, address, listing: screen.current.target ?? { address, linear: true }, offset: instance?.hexCursor ?? 0, filter };
  };
  // the history with what is on screen now. null for a tab that was left.
  const trail = () => {
    const open = tab();
    return open && instance && screen.current.instance === instance ? stay(open.trail, here()) : null;
  };

  function show(rizin: RizinInstance, place: Place, moved: boolean, hexJump: boolean) {
    const { target, lines } = screen.current;
    screen.current = { ...screen.current, target: place.listing, lines: target === place.listing ? lines : [] };
    rizin.hexCursor = place.offset;
    const { view, filter, listing, address } = place;
    useUIStore.getState().show({ view, filter, listing, ...(moved && { address }) }, hexJump);
    if (moved) rizin.seek(address).catch(error => failed(rizin, error));
  }

  // a key moves on inside the current entry.
  function go(change: Partial<Place>, { byKey = false, hexJump = true } = {}) {
    const left = trail();
    if (!left || !instance) return;
    const place = { ...here(), ...change };
    if (!byKey) save(visit(left, place));
    show(instance, place, change.address !== undefined, hexJump);
  }

  const offsetOf = (address: Address) => screen.current.links.offsetOf(address);
  const at = (address: Address) => {
    const { functions, target, lines } = screen.current;
    return { address, listing: follow(address, functions, target, lines), offset: offsetOf(address) ?? here().offset };
  };
  const byteAt = (offset: number): Partial<Place> => {
    const places = screen.current.links.addressesOf(offset);
    const address = places.length === 1 ? addressValue(places[0]) : null;
    if (address === null) return { offset };
    const { target, lines } = screen.current;
    return { ...at(address), offset, ...(target && rowAt(lines, address) >= 0 && { listing: target }) };
  };

  function seek(value: Address, view?: ActivePanel, filter = '', byKey = false) {
    const address = addressValue(value);
    if (address === null) toast.error('Address outside supported range.');
    else go({ ...at(address), ...(view && { view, filter }) }, { byKey });
  }
  // the second pane, while it follows the main view.
  const companion = () => tab()?.pane ? 'none' : tab()?.companion ?? 'none';
  // code that is open in the second pane moves there.
  const openCode = (value: Address) => seek(value, companion() === 'disasm' ? undefined : 'disasm');
  function openFile(offset: number) {
    if (!instance) return;
    if (!Number.isSafeInteger(offset) || offset < 0 || offset >= instance.imageSize) toast.error('Offset outside the file.');
    else go({ ...byteAt(offset), view: 'hex', filter: '' });
  }
  function move(index: number) {
    const left = trail();
    const place = left?.places[index];
    if (!left || !place || !instance) return;
    const moved = address64(place.address) !== address64(here().address);
    save({ ...left, index });
    show(instance, place, moved, true);
  }

  return {
    trail, seek, openCode, openFile, move,
    openView(view: ActivePanel, filter = '') {
      if (instance || !id) return go({ view, filter });
      const { listing } = useUIStore.getState();
      if (listing) useUIStore.getState().show({ view, filter, listing }, false);
      useTabStore.getState().updateTab(id, { wanted: view });
    },
    openHex(value: Address) {
      if (offsetOf(value) === null) toast.error('The file does not hold this address. Open Bytes to read the memory there.');
      else seek(value, 'hex');
    },
    // a byte of the file opens in the hex view, and an address stays there when the file holds it.
    open(place: Exclude<Located, { shared: string }>) {
      if ('offset' in place) openFile(place.offset);
      else if (here().view === 'hex' && offsetOf(place.address) !== null) seek(place.address);
      else openCode(place.address);
    },
    openFunction(address: Address) {
      const { view } = here();
      const visible = aboutFunction.includes(view) || code.includes(companion()) || (view === 'hex' && offsetOf(address) !== null);
      seek(address, visible ? undefined : 'disasm');
    },
    // the listing stays, only the row changes.
    select: (address: Address, byKey: boolean) => go({ address, offset: offsetOf(address) ?? here().offset }, { byKey }),
    // after another analysis was loaded, the code around the address is looked up again.
    refresh: () => go({ listing: { address: here().address } }, { byKey: true, hexJump: false }),
    openPage: (address: Address) => go({ ...at(address), listing: { address, linear: true } }),
    moveCursor: (offset: number, byKey: boolean) => go(byteAt(offset), { byKey, hexJump: false }),
    step(direction: 1 | -1) {
      const left = trail();
      const index = left && neighbour(left, direction);
      if (index !== null) move(index);
    },
    // the second pane keeps a place and a history of its own, and the main view stays.
    openBeside(value: Address) {
      const open = tab();
      const address = addressValue(value);
      if (address === null) toast.error('Address outside supported range.');
      else if (open) useTabStore.getState().updateTab(open.id, {
        companion: open.companion === 'decompiler' ? 'decompiler' : 'disasm',
        pane: visit(open.pane ?? noTrail, { view: 'disasm', address, listing: follow(address, screen.current.functions), offset: 0, filter: '' }),
      });
    },
    moveBeside(place: Place, byKey = false) {
      const open = tab();
      if (open?.pane) useTabStore.getState().updateTab(open.id, { pane: (byKey ? stay : visit)(open.pane, place) });
    },
    stepBeside(direction: 1 | -1) {
      const open = tab();
      const index = open?.pane && neighbour(open.pane, direction);
      if (open?.pane && index != null) useTabStore.getState().updateTab(open.id, { pane: { ...open.pane, index } });
    },
    followMain() {
      if (id) useTabStore.getState().updateTab(id, { pane: undefined });
    },
    leave() {
      const left = trail();
      if (left) save(left);
    },
    // a tab that opens shows its last place, or where its engine is. a new engine goes to the place,
    // and one that moved behind another tab takes the page along.
    arrive(rizin: RizinInstance, links: Links, restarted: boolean) {
      const open = tab();
      if (!open) return;
      const last = open.trail.places[open.trail.index];
      const engine = addressValue(rizin.getCurrentAddress()) ?? last?.address ?? 0;
      let place: Place = last ?? {
        view: firstView(useSettingsStore.getState().firstView, rizin.analysis?.info as Record<string, unknown> | null, !!rizin.currentFile?.target), address: engine, listing: { address: engine, linear: true }, offset: links.offsetOf(engine) ?? 0, filter: '',
      };
      if (!restarted && addressValue(place.address) !== addressValue(engine)) {
        place = { ...place, address: engine, listing: { address: engine }, offset: links.offsetOf(engine) ?? place.offset };
      }
      const wanted = open.command ? 'terminal' : open.wanted;
      if (wanted) {
        place = { ...place, view: wanted, filter: '' };
        useTabStore.getState().updateTab(open.id, { wanted: undefined });
      }
      save(visit(open.trail, place));
      show(rizin, place, true, true);
    },
  };
}

export type Navigation = ReturnType<typeof navigation>;

export function useNavigation(
  id: string | null, instance: RizinInstance | null, screen: RefObject<Screen>,
  failed: (instance: RizinInstance, error: unknown) => void,
): Navigation {
  const pages = useMemo(() => navigation(id, instance, screen, failed), [id, instance, screen, failed]);
  // a command, a script or a loaded project moved the engine.
  useLayoutEffect(() => instance?.onSeek(address => {
    if (addressValue(address) !== null) pages.seek(address);
  }), [instance, pages]);
  return pages;
}
