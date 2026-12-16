import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { addPlugin } from '@/lib/rizin/ownPlugins';
import { ownPlugins, removePlugin, turnPlugin, type OwnPlugin } from '@/lib/rizin/pluginStore';
import { reasonOf } from '@/lib/rizin/projectInfo';
import { isStorageRefused } from '@/lib/rizin/transaction';
import { setting } from '@/lib/settingNames';
import { formatSize } from '@/lib/utils/format';
import { ChooseFiles } from '@/components/views/ChooseFiles';
import { Button } from './Button';
import { SettingRow } from './SettingRow';

const base = import.meta.env.VITE_WASM_BASE_URL?.replace(/\/+$/, '');

const problemOf = (error: unknown) => isStorageRefused(error)
  ? 'This browser keeps nothing for this page, so no plugin can stay here. Attach the file to a project and type L with its name.' : reasonOf(error);

export function OwnPlugins() {
  const [plugins, setPlugins] = useState<OwnPlugin[]>([]);
  const [busy, setBusy] = useState('');
  const [done, setDone] = useState('');
  const [problem, setProblem] = useState('');
  useEffect(() => {
    let shown = true;
    ownPlugins().then(rows => { if (shown) setPlugins(rows); }, error => { if (shown) setProblem(problemOf(error)); });
    return () => { shown = false; };
  }, []);
  const change = async (doing: string, work: () => Promise<void>, said: string) => {
    setBusy(doing);
    setDone('');
    setProblem('');
    try {
      await work();
      setDone(said);
    } catch (error) {
      setProblem(problemOf(error));
    }
    await ownPlugins().then(setPlugins, () => undefined);
    setBusy('');
  };
  return (
    <section aria-label="Plugins of your own">
      <SettingRow {...setting('own-plugins')}>
        <Button size="sm" variant="ghost" asChild><a href={base + '/plugin-kit.zip'}>Get the kit</a></Button>
        <ChooseFiles id="own-plugins" label="Plugin file" disabled={!!busy}
          onFiles={([file]) => void change(`Loading ${file.name} in an engine of its own…`, () => addPlugin(file), `${file.name} was added. It is there in the next file you open.`)}>
          Add plugin
        </ChooseFiles>
      </SettingRow>
      {plugins.map(({ name, data, on }) => (
        <div key={name} className="flex items-start gap-2 py-1">
          <Button size="icon-sm" variant="ghost" aria-label={'Remove ' + name} title={'Remove ' + name} disabled={!!busy}
            onClick={() => void change('Removing…', () => removePlugin(name), `${name} was removed.`)}>
            <X className="h-3.5 w-3.5" />
          </Button>
          <label className="flex min-w-0 flex-1 items-start justify-between gap-6">
            <span className="min-w-0">
              <span className="block break-words">{name}</span>
              <span className="block text-xs text-ink-2">{formatSize(data.length)}</span>
            </span>
            <input type="checkbox" aria-label={name} checked={on} disabled={!!busy} className="mt-0.5 h-4 w-4 shrink-0"
              onChange={event => void change('Saving…', () => turnPlugin(name, event.target.checked), '')} />
          </label>
        </div>
      ))}
      {(busy || done) && <p role="status" className="text-ink-2">{busy || done}</p>}
      {problem && <p role="alert" className="text-danger [overflow-wrap:anywhere]">{problem}</p>}
    </section>
  );
}
