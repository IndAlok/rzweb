import { Dialog, DialogContent, DialogHeader, DialogTitle, Button } from '@/components/ui';
import { useUIStore } from '@/stores';
import { Keyboard } from 'lucide-react';
import { GLOBAL_SHORTCUTS, PANEL_SHORTCUTS, ALT_KEY } from '@/lib/shortcuts';
import { VIEWS } from '@/lib/views';

export function ShortcutsDialog() {
  const { shortcutsDialogOpen, setShortcutsDialogOpen } = useUIStore();

  const viewShortcuts = VIEWS.flatMap(({ title, digit }) => digit ? [{ keys: [ALT_KEY, String(digit)], description: `Go to ${title}` }] : []);

  const groups = [
    { title: 'General', items: GLOBAL_SHORTCUTS },
    { title: 'Views', items: viewShortcuts },
    ...PANEL_SHORTCUTS.map(({ view, items }) => ({ title: VIEWS.find(({ id }) => id === view)!.title, items })),
  ];

  return (
    <Dialog open={shortcutsDialogOpen} onOpenChange={setShortcutsDialogOpen}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Keyboard className="h-5 w-5 text-primary" />
            Keyboard Shortcuts
          </DialogTitle>
        </DialogHeader>

        <div tabIndex={0} role="region" aria-label="All shortcuts" className="mt-4 max-h-[min(440px,45dvh)] overflow-y-auto scrollbar-thin">
          <div className="space-y-5">
            {groups.map((group) => (
              <div key={group.title}>
                <p className="px-2 pb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{group.title}</p>
                <div className="space-y-1">
                  {group.items.map((s, i) => (
                    <div key={i} className="flex items-center justify-between py-2 border-b border-border/40 last:border-0 px-2">
                      <span className="text-sm font-medium">{s.description}</span>
                      <div className="flex gap-1">
                        {s.keys.map((k, j) => (
                          <kbd key={j} className="h-6 min-w-[24px] flex items-center justify-center px-1.5 rounded border border-border bg-muted text-[10px] font-mono shadow-sm">
                            {k}
                          </kbd>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-6 flex justify-end">
          <Button onClick={() => setShortcutsDialogOpen(false)}>Close</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
