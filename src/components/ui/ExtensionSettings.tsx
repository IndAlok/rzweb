import { X } from 'lucide-react';
import { useExtensionStore } from '@/stores/extensionStore';

export function ExtensionSettings() {
  const { enabled, known, setEnabled, turn, forget } = useExtensionStore();
  return (
    <section aria-label="Extensions" className="space-y-3 border-t border-border pt-4">
      <div className="flex items-center justify-between">
        <div className="space-y-0.5">
          <label htmlFor="extensions" className="text-sm font-medium">Extensions</label>
          <p className="text-[10px] text-muted-foreground">
            Scripts with an @extension line. Each one asks before its first run, and again when its text changes.
          </p>
        </div>
        <input id="extensions" type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)}
          className="h-4 w-4 rounded border-border" />
      </div>
      {known.map(({ name, version, access, on }) => (
        <div key={name} className="flex items-center gap-3">
          <label className="flex min-w-0 flex-1 items-center justify-between gap-3">
            <span className="min-w-0">
              <span className="block break-words text-xs font-medium">{name} {version}</span>
              <span className="block text-[10px] text-muted-foreground">
                {access.length ? 'Access: ' + access.join(', ') : 'No access to projects'}
              </span>
            </span>
            <input type="checkbox" checked={on} disabled={!enabled} onChange={event => turn(name, event.target.checked)}
              className="h-4 w-4 shrink-0 rounded border-border" />
          </label>
          <button onClick={() => forget(name)} aria-label={'Forget ' + name} title="Forget. It asks again before the next run."
            className="rounded p-1 text-muted-foreground hover:text-destructive">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </section>
  );
}
