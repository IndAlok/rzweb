import { X } from 'lucide-react';
import { useExtensionStore } from '@/stores/extensionStore';
import { Button } from './Button';

export function ExtensionSettings() {
  const { enabled, known, setEnabled, turn, forget } = useExtensionStore();
  return (
    <section aria-label="Extensions" className="border-t border-rule py-2">
      <label className="flex items-start justify-between gap-6 py-1">
        <span className="min-w-0">
          Extensions
          <span className="block text-xs text-ink-2">Scripts with an @extension line. Each one asks before its first run, and again when its text changes.</span>
        </span>
        <input id="extensions" type="checkbox" aria-label="Extensions" checked={enabled} onChange={event => setEnabled(event.target.checked)} className="mt-0.5 h-4 w-4 shrink-0" />
      </label>
      {known.map(({ name, version, access, on }) => (
        <div key={name} className="flex items-start gap-2 py-1">
          <Button size="icon-sm" variant="ghost" aria-label={'Forget ' + name} title="Forget. It asks again before the next run." onClick={() => forget(name)}>
            <X className="h-3.5 w-3.5" />
          </Button>
          <label className="flex min-w-0 flex-1 items-start justify-between gap-6">
            <span className="min-w-0">
              <span className="block break-words">{name} {version}</span>
              <span className="block text-xs text-ink-2">{access.length ? 'Access: ' + access.join(', ') : 'No access to projects'}</span>
            </span>
            <input type="checkbox" aria-label={`${name} ${version}`} checked={on} disabled={!enabled} onChange={event => turn(name, event.target.checked)} className="mt-0.5 h-4 w-4 shrink-0" />
          </label>
        </div>
      ))}
    </section>
  );
}
