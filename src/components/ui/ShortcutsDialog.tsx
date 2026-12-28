import { useState } from 'react';
import { Dialog, DialogPanel, Input, Kbd } from '@/components/ui';
import { CODE_SHORTCUTS, GLOBAL_SHORTCUTS, keyText, PANEL_SHORTCUTS, TABLE_SHORTCUTS, ALT_KEY } from '@/lib/shortcuts';
import { VIEWS } from '@/lib/views';
import { useUIStore } from '@/stores';

const viewShortcuts = VIEWS.flatMap(({ title, digit }) => digit ? [{ keys: [ALT_KEY, String(digit)], description: `Go to ${title}` }] : []);
const allGroups = [
  { title: 'General', items: GLOBAL_SHORTCUTS },
  { title: 'Views', items: viewShortcuts },
  { title: 'Tables', items: TABLE_SHORTCUTS },
  { title: 'Code views', items: CODE_SHORTCUTS },
  ...PANEL_SHORTCUTS.map(({ view, items }) => ({ title: VIEWS.find(({ id }) => id === view)!.title, items })),
];

function Shortcuts() {
  const [query, setQuery] = useState('');
  const words = query.toLowerCase().split(/[\s+]+/).filter(Boolean);
  const groups = allGroups.map(({ title, items }) => ({
    title,
    items: items.filter(({ keys, description }) => {
      const text = `${title} ${description} ${keyText(keys)}`.toLowerCase();
      return keyText(keys) && words.every(word => text.includes(word));
    }),
  })).filter(({ items }) => items.length);
  const count = groups.reduce((sum, { items }) => sum + items.length, 0);

  return <>
    <div className="sticky -top-1 z-10 -mx-5 flex items-center gap-3 bg-raised px-5 pb-2 pt-1">
      <Input className="sm max-w-[280px]" type="search" aria-label="Search shortcuts" placeholder="Search by key or by what it does" value={query} onChange={event => setQuery(event.target.value)} />
      <span role="status" className="text-xs text-ink-2">{words.length ? count === 1 ? '1 shortcut' : `${count} shortcuts` : ''}</span>
    </div>
    <div className="gap-8 sm:columns-2">
      {groups.map(({ title, items }) => (
        <section key={title} className="mb-4 break-inside-avoid">
          <h3 className="border-b border-rule pb-1 font-semibold">{title}</h3>
          <dl>
            {items.map(({ keys, description }) => (
              <div key={keyText(keys) + description} className="flex items-center justify-between gap-4 py-0.5">
                <dt>{description}</dt>
                <dd><Kbd keys={keys} /></dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  </>;
}

export function ShortcutsDialog() {
  const open = useUIStore(state => state.shortcutsDialogOpen);
  const { setShortcutsDialogOpen } = useUIStore.getState();
  return (
    <Dialog open={open} onOpenChange={setShortcutsDialogOpen}>
      <DialogPanel title="Keyboard shortcuts" width="lg" tall><Shortcuts /></DialogPanel>
    </Dialog>
  );
}
