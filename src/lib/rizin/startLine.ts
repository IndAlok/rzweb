import { useScriptStore } from '@/stores/scriptStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { checkOpenedWith, formOf, keptOptions, readBesideFile, type OpenedWith, type StartRun } from '../../../mcp/src/startOptions';
import { draftOf, emptyDraft, type OpeningDraft } from './rawMapping';

// the options that the other fields of the form do not have, ready for opening. the start script goes first.
export function takeOptions(line: string, had: OpenedWith['before'] = []): { options?: OpenedWith; starting?: StartRun } {
  const typed = readBesideFile(line);
  const { scripts } = useScriptStore.getState();
  const { startScript } = useSettingsStore.getState();
  const own = !typed.bare && scripts.find(({ id }) => id === startScript)?.name;
  if (own && !typed.before.includes(own)) typed.before.unshift(own);
  const take = (option: string, names: string[]) => names.map(name => {
    if (name.endsWith('.js')) throw new Error(`${option}: ${name} is JavaScript. Run it in the Scripts view.`);
    const script = scripts.find(script => script.name === name);
    const text = script?.content ?? (option === '-I' ? had.find(script => script.name === name)?.text : undefined);
    if (text === undefined) throw new Error(`${option}: No saved script is called ${name}. Save it in the Scripts view first.`);
    return { name, text };
  });
  const before = take('-I', typed.before);
  const late = take('-i', typed.scripts);
  const kept = keptOptions(typed);
  const { commands, silent, quiet } = typed;
  return {
    options: kept ? checkOpenedWith({ line: kept, before }) : undefined,
    starting: late.length || commands.length ? { scripts: late, commands, silent, quiet } : undefined,
  };
}

// what a typed line says for the form. aa has no option, so it stays, and so does what a target has beyond its options.
export function readLine(line: string, now: { draft: OpeningDraft; target?: Parameters<typeof draftOf>[0]; depth: number }) {
  const { target, loadBase = '', depth = now.depth === 1 ? 1 : 0, writable = false, options = '' } = formOf(readBesideFile(line));
  const own = now.target && draftOf(now.target);
  const next = target ? draftOf(target) : { ...emptyDraft, loadBase };
  const same = !!target && !!own && (['arch', 'bits', 'bigEndian', 'base'] as const).every(field => own[field] === next[field]);
  return { draft: same ? now.draft : next, depth, writable, rest: options };
}
