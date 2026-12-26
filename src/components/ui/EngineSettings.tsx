import { useEffect, useMemo, useRef, useState, type SyntheticEvent } from 'react';
import { composes } from '@/lib/shortcuts';
import { reasonOf } from '@/lib/reasons';
import { toast } from '@/lib/toast';
import type { RizinInstance } from '@/lib/rizin';
import { useUIStore } from '@/stores';
import { changedFirst, findSettings, optionValue, type EngineSetting } from '../../../mcp/src/settings';
import { Button } from './Button';

const pageSize = 25;

function Control({ id, setting, save }: { id: string; setting: EngineSetting; save: (value: string) => void }) {
  const { type, value, options, multiple } = setting;
  const [text, setText] = useState(value);
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    setText(value);
  }
  if (type === 'bool') {
    return <input id={id} type="checkbox" checked={value === 'true'} className="mt-0.5 h-4 w-4 shrink-0"
      onChange={event => save(String(event.target.checked))} />;
  }
  if (options && !multiple) {
    const listed = options.some(option => optionValue(option) === value);
    return (
      <select id={id} className="field sm w-44 shrink-0" value={value} onChange={event => save(event.target.value)}>
        {!listed && <option value={value}>{value}</option>}
        {options.map(option => <option key={option} value={optionValue(option)}>{option}</option>)}
      </select>
    );
  }
  const submit = ({ currentTarget }: SyntheticEvent<HTMLInputElement>) => {
    if (currentTarget.value !== value) save(currentTarget.value);
  };
  return <input id={id} className="field sm w-44 shrink-0 font-mono text-xs" value={text} onChange={event => setText(event.target.value)}
    onBlur={submit} onKeyDown={event => { if (event.key === 'Enter' && !composes(event.nativeEvent)) submit(event); }} />;
}

export function EngineSettings({ rizin, name }: { rizin: RizinInstance; name: string }) {
  const section = useRef<HTMLElement>(null);
  const [settings, setSettings] = useState<Map<string, EngineSetting> | null>(null);
  // a row stays where it is when it changes.
  const [order, setOrder] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [start, setStart] = useState(0);
  const [saving, setSaving] = useState('');
  const [failure, setFailure] = useState<{ name?: string; message: string } | null>(null);

  useEffect(() => {
    let current = true;
    rizin.settings().then(rows => {
      if (!current) return;
      setSettings(new Map(rows.map(row => [row.name, row])));
      setOrder(changedFirst(rows).map(row => row.name));
    }, error => { if (current) setFailure({ message: 'Could not read the settings. ' + reasonOf(error) }); });
    return () => { current = false; };
  }, [rizin]);

  const rows = useMemo(() => findSettings(order.map(key => settings!.get(key)!), search), [settings, order, search]);

  const save = async (setting: string, value: string) => {
    setSaving(setting);
    setFailure(null);
    try {
      await rizin.editSetting(setting, value);
      const changed = await rizin.settings();
      setSettings(new Map(changed.map(row => [row.name, row])));
    } catch (error) {
      const message = reasonOf(error);
      // the click that closes the dialog or goes to another tab also sends what was typed.
      if (section.current && useUIStore.getState().settingsDialogOpen) setFailure({ name: setting, message });
      else toast.error(setting + ' not changed', { description: message });
    } finally {
      setSaving('');
    }
  };

  return (
    <section ref={section} className="space-y-3">
      <div>
        <h4 className="font-semibold">Settings of Rizin for {name}</h4>
        <p className="text-ink-2">
          They belong to this project and are saved with it. Analysis settings count from the next analysis on.
        </p>
      </div>
      {failure && !failure.name && <p role="alert" className="text-danger">{failure.message}</p>}
      {!settings && !failure && <p role="status" className="text-ink-2">
        {rizin.job?.status === 'analyzing' ? 'Waiting for the analysis…' : 'Reading the settings…'}
      </p>}
      {settings && <>
        <input type="search" className="field sm w-full" value={search} aria-label="Search engine settings"
          placeholder="Find a setting by name or description"
          onChange={event => { setSearch(event.target.value); setStart(0); }} />
        <ul className="divide-y divide-rule">
          {rows.slice(start, start + pageSize).map(setting => {
            const { name: key, value, opened, options, multiple, description, locked } = setting;
            const id = 'setting-' + key;
            return (
              <li key={key} className="flex items-start justify-between gap-4 py-2">
                <div className="min-w-0 text-xs text-ink-2">
                  <label htmlFor={locked ? undefined : id} translate="no" className="block break-all font-mono text-ink">{key}</label>
                  {description && <p>{description}</p>}
                  {multiple && <p>Any of: {options!.join(', ')}</p>}
                  {locked && <p>{locked}</p>}
                  {opened !== undefined && <p>
                    Changed. It was {opened || 'empty'} when the file was opened.{' '}
                    <Button variant="link" className="h-auto text-xs" aria-label={'Reset ' + key} onClick={() => void save(key, opened)}>Reset</Button>
                  </p>}
                  {saving === key && <p role="status">Saving…</p>}
                  {failure?.name === key && <p role="alert" className="text-danger">{failure.message}</p>}
                </div>
                {locked ? <span translate="no" className="max-w-44 shrink-0 break-all text-right font-mono text-xs text-ink-2">{value}</span>
                  : <Control id={id} setting={setting} save={next => void save(key, next)} />}
              </li>
            );
          })}
        </ul>
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span className="tabular-nums text-ink-2" role="status">
            {rows.length ? `${start + 1}–${Math.min(start + pageSize, rows.length)} of ${rows.length}` : 'No matches'}
          </span>
          <div className="flex gap-1">
            <Button size="sm" variant="outline" disabled={!start} onClick={() => setStart(start - pageSize)}>Previous</Button>
            <Button size="sm" variant="outline" disabled={start + pageSize >= rows.length} onClick={() => setStart(start + pageSize)}>Next</Button>
          </div>
        </div>
      </>}
    </section>
  );
}
