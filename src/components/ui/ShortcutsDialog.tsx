import { Dialog, DialogContent, DialogHeader, DialogTitle, Kbd, ScrollArea } from '@/components/ui';
import { GLOBAL_SHORTCUTS, keyText, PANEL_SHORTCUTS, TABLE_SHORTCUTS, ALT_KEY } from '@/lib/shortcuts';
import { VIEWS } from '@/lib/views';
import { useUIStore } from '@/stores';

export function ShortcutsDialog() {
  const shortcutsDialogOpen = useUIStore(state => state.shortcutsDialogOpen);
  const { setShortcutsDialogOpen } = useUIStore.getState();

  const viewShortcuts = VIEWS.flatMap(({ title, digit }) => digit ? [{ keys: [ALT_KEY, String(digit)], description: `Go to ${title}` }] : []);
  const groups = [
    { title: 'General', items: GLOBAL_SHORTCUTS },
    { title: 'Views', items: viewShortcuts },
    { title: 'Tables', items: TABLE_SHORTCUTS },
    ...PANEL_SHORTCUTS.map(({ view, items }) => ({ title: VIEWS.find(({ id }) => id === view)!.title, items })),
  ];

  return (
    <Dialog open={shortcutsDialogOpen} onOpenChange={setShortcutsDialogOpen}>
      <DialogContent aria-describedby={undefined} className="max-w-3xl grid-rows-[auto_1fr] gap-0 p-0 [--head:22px] max-sm:h-dvh sm:max-h-[min(92vh,680px)]">
        <DialogHeader className="border-b border-rule px-5 py-3">
          <DialogTitle>Keyboard shortcuts</DialogTitle>
        </DialogHeader>
        <ScrollArea tabIndex={0} role="region" aria-label="All shortcuts" className="min-h-0 gap-8 p-5 focus-visible:-outline-offset-2 sm:columns-2">
          {groups.map(group => (
            <section key={group.title} className="mb-5 break-inside-avoid">
              <h3 className="border-b border-rule pb-1 font-semibold">{group.title}</h3>
              <dl>
                {group.items.filter(({ keys }) => keyText(keys)).map((item, at) => (
                  <div key={at} className="flex items-center justify-between gap-4 py-0.5">
                    <dt>{item.description}</dt>
                    <dd><Kbd keys={item.keys} /></dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
