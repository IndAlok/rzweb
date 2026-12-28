import { useMemo, useRef, useState } from 'react';
import { toast } from '@/lib/toast';
import type { StoreApi } from 'zustand';
import { duration, editScript, ExtensionFailed, readHeader, runExtension, type Extension, type TitledResult } from '@/lib/extensions';
import type { RizinInstance } from '@/lib/rizin';
import { sha256 } from '@/lib/rizin/runtimeAssets';
import { tabState } from '@/lib/utils/tabState';
import { createTemporaryExtensions, useExtensionStore, type KnownExtension } from '@/stores/extensionStore';
import type { ScriptPanel } from '@/stores/scriptPanel';

const privateExtensions = tabState(createTemporaryExtensions);
const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error);

export interface ExtensionQuestion {
  extension: Extension;
  before?: KnownExtension;
  temporary: boolean;
  allow: () => void;
}

export function useExtension(rizin: RizinInstance, panel: StoreApi<ScriptPanel>, failedAt: (source: string, line?: number) => number | null) {
  const [question, setQuestion] = useState<ExtensionQuestion | null>(null);
  const starting = useRef(false);
  const store = useMemo(() => rizin.temporary ? privateExtensions(rizin) : useExtensionStore, [rizin]);

  const start = async (extension: Extension, source: string) => {
    const { name, version, seconds } = extension;
    const halt = new AbortController();
    rizin.ended.addEventListener('abort', () => halt.abort(), { signal: halt.signal });
    const logs: string[] = [];
    let last: ReturnType<RizinInstance['scriptCall']> | undefined;
    let result: TitledResult | null = null;
    let outcome = '';
    let line: number | null = null;
    // the timeout starts when rizin is free.
    const free = rizin.scriptCall('capabilities', []);
    panel.setState({ request: free.id, shown: 'output', output: '', outcome, result });
    try {
      await free;
      panel.setState({ request: null, stop: () => halt.abort(), outcome: `Running “${name}”. It is stopped after ${duration(seconds)}.` });
      const { result: returned, edits } = await runExtension(extension, source, {
        call: async (call, args) => (await (last = rizin.scriptCall(call, args))).value, logs, signal: halt.signal,
      });
      result = { ...returned, title: name, version };
      if (edits.length) {
        const answer = rizin.runScript(editScript(extension, edits), 'js');
        panel.setState({ request: answer.id, stop: null });
        const { changed, error } = await answer;
        if (changed) outcome = 'This extension changed the project.';
        if (error) logs.push('Error: ' + error);
      }
    } catch (error) {
      logs.push('Error: ' + messageOf(error));
      if (error instanceof ExtensionFailed) line = failedAt(source, error.line);
      if (last) rizin.stop(last.id);
    }
    panel.setState({ output: logs.join('\n'), result, outcome, line, request: null, stop: null });
  };

  const run = async (source: string) => {
    const refuse = (reason: string) => panel.setState({ shown: 'output', output: 'Error: ' + reason, outcome: '', result: null });
    let extension: Extension;
    try {
      extension = readHeader(source);
    } catch (error) {
      return refuse(messageOf(error));
    }
    const { name } = extension;
    const { enabled, known } = useExtensionStore.getState();
    const before = [...store.getState().known, ...known].filter(item => item.name === name);
    if (!enabled) return refuse('Extensions are turned off in Settings.');
    if (before.some(({ on }) => !on)) return refuse(`“${name}” is turned off in Settings.`);
    if (starting.current) return;
    starting.current = true;
    const hash = await sha256(new TextEncoder().encode(source)).finally(() => { starting.current = false; });
    if (before.some(({ hashes }) => hashes.includes(hash))) return start(extension, source);
    setQuestion({
      extension, before: before[0], temporary: rizin.temporary,
      allow: () => {
        try {
          store.getState().allow(extension, hash);
        } catch (error) {
          toast.error('Permission not saved', { description: 'It asks again after a reload. ' + messageOf(error) });
        }
        void start(extension, source);
      },
    });
  };

  return { run, question, close: () => setQuestion(null) };
}
