import { useEffect, useRef, useState } from 'react';
import { Button, Input, Select } from '@/components/ui';
import { SettingRow } from '@/components/ui/SettingRow';
import { askModel, listModels, lookAtModel } from '@/lib/assistant/ask';
import { cannotAsk, Problem } from '@/lib/assistant/problems';
import { called, hostOf, providers, smallContext } from '@/lib/assistant/providers';
import { chooseProvider, forgetProvider, setupOf, useSetup } from '@/lib/assistant/setupStore';
import { usedText } from '@/lib/assistant/talk';
import type { Model, ProviderId } from '@/lib/assistant/types';
import { setting } from '@/lib/settingNames';
import { visibleText } from '@/lib/visibleText';
import { keepsSettings } from '@/stores/siteStorage';

type Work = 'models' | 'model' | 'try';
interface Said { text: string; detail?: string; bad?: boolean }

export function AssistantSettings() {
  const state = useSetup();
  const { provider, address, key, workspace, model, keep } = state;
  // only for as long as the page is open, the list belongs to one provider and key.
  const [models, setModels] = useState<Model[] | null>(null);
  const [busy, setBusy] = useState<Work | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const work = useRef<AbortController | null>(null);
  useEffect(() => () => work.current?.abort(), []);

  // whatever is under way was about the setup before this change.
  const change = (next: Partial<typeof state>) => {
    work.current?.abort();
    setBusy(null);
    setSaid(null);
    useSetup.setState(next);
  };
  const run = async (kind: Work, task: (signal: AbortSignal) => Promise<Said | null>) => {
    work.current?.abort();
    const { signal } = work.current = new AbortController();
    setBusy(kind);
    setSaid(null);
    let next: Said | null = null;
    try {
      next = await task(signal);
    } catch (error) {
      next = { bad: true, text: error instanceof Error ? error.message : String(error), detail: error instanceof Problem ? error.detail : undefined };
    }
    if (signal.aborted) return;
    setBusy(null);
    setSaid(next);
  };

  const about = provider && providers[provider];
  const wrong = provider && address ? cannotAsk({ address, key }) : null;
  const missing = !provider ? null : !address ? 'Enter the address of the server first.' : wrong ? wrong.message : about!.key === 'needed' && !key ? 'Enter a key first.' : null;
  const setup = setupOf(state);

  const readModels = () => run('models', async signal => {
    const list = await listModels({ provider: provider!, address, key, ...workspace && { workspace } }, signal);
    if (signal.aborted) return null;
    setModels(list);
    return list.length ? { text: `${list.length === 1 ? '1 model' : `${list.length} models`} read. Choose one.` } : { bad: true, text: `${called({ provider: provider!, address })} names no model that can answer here.` };
  });
  const take = (chosen: Model | null) => {
    change({ model: chosen });
    const next = setupOf(useSetup.getState());
    if (chosen && next && (provider === 'ollama' || provider === 'llamacpp')) void run('model', async signal => {
      const known = await lookAtModel(next, signal);
      if (!signal.aborted) useSetup.setState({ model: known });
      return null;
    });
  };
  const tryIt = () => run('try', async signal => {
    const began = performance.now();
    const answer = await askModel(setup!, { id: crypto.randomUUID(), system: 'Answer in one short sentence.', tools: [], turns: [{ role: 'user', text: 'Say that you are ready.' }] },
      { signal, show: () => {}, waiting: pause => { if (pause) setSaid({ text: pause.problem.message + ' It asks again by itself.' }); } });
    // ollama only tells the context of a model that runs, which it does now.
    if (provider === 'ollama') {
      const known = await lookAtModel(setup!, signal);
      if (!signal.aborted) useSetup.setState({ model: known });
    }
    if (answer.end === 'refused' || !answer.reply.text.trim()) return { bad: true, text: `${setup!.model.name} was reached, but it gave no answer. Try another model.` };
    return { text: `${setup!.model.name} answers after ${((performance.now() - began) / 1000).toFixed(1)} s${answer.usage ? `, ${usedText(answer.usage)}` : ''}.`, detail: answer.reply.text.trim() };
  });

  const list = models ?? (model ? [model] : []);
  const shown = model && !list.some(({ id }) => id === model.id) ? [model, ...list] : list;
  const text = (id: string, label: string, hint: string, value: string, put: (value: string) => void, more: { type?: string; placeholder?: string } = {}) => (
    <SettingRow id={id} label={label} hint={hint}>
      <Input id={id} className="sm w-56 max-w-full" autoComplete="off" spellCheck={false} aria-describedby={id + '-hint'} value={value} {...more} onChange={({ target }) => put(target.value.trim())} />
    </SettingRow>
  );

  return (
    <>
      <p className="max-w-prose pb-2 text-ink-2">
        Everything in RzWeb works without it. Nothing is sent before you press a button here or ask a question. A question goes to the provider with what the tools return about the program, never the whole file. The provider bills your account.
      </p>
      <SettingRow {...setting('assistant-provider')}>
        <Select id="assistant-provider" className="sm w-40" aria-describedby="assistant-provider-hint" value={provider ?? ''} onChange={({ target }) => {
          work.current?.abort();
          setBusy(null);
          setSaid(null);
          setModels(null);
          if (target.value) chooseProvider(target.value as ProviderId); else forgetProvider();
        }}>
          <option value="">None</option>
          {Object.entries(providers).map(([id, { name }]) => <option key={id} value={id}>{name}</option>)}
        </Select>
      </SettingRow>
      {about && <>
        {about.own && text('assistant-address', 'Address', 'Where the server answers, with /v1 at the end for most of them.', address, next => { setModels(null); change({ address: next, model: null }); }, { placeholder: 'http://localhost:8000/v1' })}
        {text('assistant-key', 'Key', about.key === 'needed' ? `A key of your account at ${about.name}. It stays in memory until this page is closed.` : 'Only if the server asks for one.', key,
          next => { setModels(null); change({ key: next }); }, { type: 'password' })}
        {key && <SettingRow id="assistant-keep" label="Keep on this device" hint="Stores the key readable in this browser. Everyone who uses this browser can read it.">
          <input id="assistant-keep" type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" aria-describedby="assistant-keep-hint" checked={keep} disabled={!keepsSettings()} onChange={({ target }) => change({ keep: target.checked })} />
        </SettingRow>}
        {provider === 'anthropic' && text('assistant-workspace', 'Workspace', 'Only for a key of the whole organization: the id of the workspace that pays.', workspace, next => { setModels(null); change({ workspace: next }); }, { placeholder: 'wrkspc_…' })}
        <SettingRow id="assistant-model" label="Model" hint={missing ?? (models || model ? undefined : `Asks ${hostOf(address)} which models there are.`)}>
          {shown.length > 0 && <Select id="assistant-model" className="sm w-56 max-w-full" value={model?.id ?? ''} onChange={({ target }) => take(shown.find(({ id }) => id === target.value) ?? null)}>
            {!model && <option value="">Choose a model</option>}
            {shown.map(({ id, name }) => <option key={id} value={id}>{visibleText(name)}</option>)}
          </Select>}
          <Button size="sm" variant="outline" loading={busy === 'models'} disabled={!!missing || !!busy} onClick={() => void readModels()}>Read models</Button>
        </SettingRow>
        {model?.tools === false && <p className="border-t border-rule py-2.5 text-danger">{model.name} cannot use tools, so it cannot look into the program. Choose another model.</p>}
        {setup && smallContext(setup) && <p className="border-t border-rule py-2.5">{smallContext(setup)}</p>}
        {setup && <SettingRow label="Try it" hint="Sends one short question that says nothing about your files.">
          <Button size="sm" loading={busy === 'try'} disabled={!!missing || !!busy} onClick={() => void tryIt()}>Try the model</Button>
        </SettingRow>}
      </>}
      <div role="status" className="border-t border-rule py-2.5 [overflow-wrap:anywhere] empty:hidden">
        {said && <p className={said.bad ? 'text-danger' : undefined}>{said.text}</p>}
        {said?.detail && <p className="pt-1 text-xs text-ink-2">{visibleText(said.detail)}</p>}
      </div>
    </>
  );
}
