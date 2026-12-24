import { useStore } from 'zustand';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ChangeEvent } from 'react';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { EditorState, Compartment } from '@codemirror/state';
import { history, historyField, historyKeymap, defaultKeymap, indentWithTab } from '@codemirror/commands';
import { foldGutter, foldKeymap, bracketMatching, indentOnInput } from '@codemirror/language';
import { autocompletion, completionKeymap } from '@codemirror/autocomplete';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { confirmed } from '@/lib/ask';
import { toast } from '@/lib/toast';
import { useScriptStore, useSettingsStore, type SavedScript } from '@/stores';
import { createTemporaryScript } from '@/stores/scriptStore';
import { describeText, scriptPanel, type ScriptPanel } from '@/stores/scriptPanel';
import { useExtension } from '@/hooks';
import { useTheme } from '@/providers';
import { cn, stripAnsi } from '@/lib/utils';
import { tabState } from '@/lib/utils/tabState';
import { languageExtension, editorTheme, completionSource, languageOf } from '@/lib/codemirror';
import { Button, Input, ScrollArea } from '@/components/ui';
import { Play, Save, Plus, Square, Trash2, FileCode, Upload, Download, Undo2 } from 'lucide-react';
import type { RizinInstance } from '@/lib/rizin';
import { describeRequest } from '@/lib/rizin/closing';
import type { ScriptResult } from '@/lib/rizin/scriptApi';
import type { TableControls } from '@/components/ui/DataTable';
import { ScriptApi } from './ScriptApi';
import { ExtensionDialog, ExtensionOutput } from './ScriptExtension';

interface ScriptsViewProps {
  rizin: RizinInstance;
  className?: string;
  // text that another view sent here.
  sent?: string;
  onSentConsumed: () => void;
  // asks whether to restart the engine, for a script that nothing else ends.
  onRestart: () => void;
  // where the addresses in the table of an extension lead.
  controls: TableControls;
}

const privateScripts = tabState(createTemporaryScript);

function outcomeOf({ changed, unlocked }: ScriptResult) {
  const did = [changed && 'changed the project', unlocked && 'unlocked editing'].filter(Boolean);
  return did.length ? `This script ${did.join(' and ')}.` : '';
}

function attempt(failure: string, change: () => void, advice = '') {
  try {
    change();
  } catch (error) {
    const full = error instanceof DOMException && error.name === 'QuotaExceededError';
    const reason = full ? 'Browser storage is full.' : error instanceof Error ? error.message : String(error);
    toast.error(failure, { description: reason + advice });
  }
}

export function ScriptsView({ rizin, className, sent, onSentConsumed, onRestart, controls }: ScriptsViewProps) {
  // a closed engine no longer knows its tab or that it was private, so ask once.
  const store = useMemo(() => rizin.currentFile && !rizin.temporary ? useScriptStore : privateScripts(rizin), [rizin]);
  const panel = useMemo(() => scriptPanel(rizin), [rizin]);
  const { scripts, upsertScript, deleteScript } = useStore(store);
  const { name, opened, extension, output, result, outcome, shown, request, stop } = useStore(panel);
  const { run: runExtension, question, close } = useExtension(rizin, panel);
  const [undoing, setUndoing] = useState(false);
  const [, update] = useReducer((count: number) => count + 1, 0);
  useEffect(() => rizin.onStateChanged(update), [rizin]);
  const running = request !== null || stop !== null;
  const first = request !== null && rizin.ahead(request);
  const step = request !== null ? rizin.stopStep(request) : 'ask';
  const { terminalAutocompleteMinChars, terminalAutocompleteMaxResults } = useSettingsStore();
  const { resolvedThemeId, resolvedTheme } = useTheme();

  const editorParentRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const langCompartment = useRef(new Compartment());
  const themeCompartment = useRef(new Compartment());
  const completionCompartment = useRef(new Compartment());
  const uploadRef = useRef<HTMLInputElement>(null);

  const language = languageOf(name || '.rz');
  const table = shown === 'output' && !!result && 'rows' in result;

  const runRef = useRef<() => void>(() => {});
  const saveRef = useRef<() => void>(() => {});
  const resolvedThemeRef = useRef(resolvedTheme);
  const rizinRef = useRef(rizin);
  const minCharsRef = useRef(terminalAutocompleteMinChars);
  const maxResultsRef = useRef(terminalAutocompleteMaxResults);
  resolvedThemeRef.current = resolvedTheme;
  rizinRef.current = rizin;
  minCharsRef.current = terminalAutocompleteMinChars;
  maxResultsRef.current = terminalAutocompleteMaxResults;

  const getSource = useCallback(() => viewRef.current?.state.doc.toString() ?? '', []);

  const editorState = useCallback((doc: string, saved?: unknown) => {
    const dark = resolvedThemeRef.current === 'dark';
    const language = languageOf(panel.getState().name || '.rz');
    const config = {
      doc,
      extensions: [
        lineNumbers(),
        foldGutter(),
        history(),
        bracketMatching(),
        indentOnInput(),
        highlightSelectionMatches(),
        EditorView.contentAttributes.of({ 'aria-label': 'Script' }),
        EditorView.updateListener.of(({ docChanged, state }) => {
          if (!docChanged) return;
          panel.setState(({ text }) => describeText(state.doc.toString(), text));
        }),
        langCompartment.current.of(languageExtension(language)),
        completionCompartment.current.of(
          autocompletion({
            override: [completionSource(language, rizinRef.current.getCommandCatalog(), minCharsRef.current)],
            maxRenderedOptions: maxResultsRef.current,
          })
        ),
        themeCompartment.current.of(editorTheme(dark)),
        keymap.of([
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
          ...completionKeymap,
          ...foldKeymap,
          indentWithTab,
          { key: 'Mod-Enter', run: () => { runRef.current(); return true; } },
          { key: 'Mod-s', preventDefault: true, run: () => { saveRef.current(); return true; } },
        ]),
      ],
    };
    return saved ? EditorState.fromJSON(saved, config, { history: historyField }) : EditorState.create(config);
  }, [panel]);

  useEffect(() => {
    if (!editorParentRef.current) return;
    const { text, editor } = panel.getState();
    const view = new EditorView({ state: editorState(text, editor), parent: editorParentRef.current });
    viewRef.current = view;
    return () => {
      panel.setState({ editor: view.state.toJSON({ history: historyField }) });
      view.destroy();
      viewRef.current = null;
    };
  }, [editorState, panel]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: themeCompartment.current.reconfigure(editorTheme(resolvedTheme === 'dark')),
    });
  }, [resolvedThemeId, resolvedTheme]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: [
        langCompartment.current.reconfigure(languageExtension(language)),
        completionCompartment.current.reconfigure(
          autocompletion({
            override: [completionSource(language, rizin.getCommandCatalog(), terminalAutocompleteMinChars)],
            maxRenderedOptions: terminalAutocompleteMaxResults,
          })
        ),
      ],
    });
  }, [language, rizin, terminalAutocompleteMinChars, terminalAutocompleteMaxResults]);

  const show = useCallback(async (next: Pick<ScriptPanel, 'name' | 'opened' | 'text'>) => {
    if (panel.getState().edited && !await confirmed('Replace the unsaved text in the editor?', { accept: 'Replace', danger: true })) return;
    panel.setState({ ...next, ...describeText(next.text, next.text) });
    // a new state, so undo cannot bring one script's text into another.
    viewRef.current?.setState(editorState(next.text));
  }, [editorState, panel]);

  useEffect(() => {
    if (sent === undefined) return;
    void show({ name: '', opened: null, text: sent.replace(/\r\n?/g, '\n') });
    onSentConsumed();
  }, [sent, onSentConsumed, show]);

  const loadScript = useCallback((script: SavedScript) => {
    void show({ name: script.name, opened: script, text: script.content });
  }, [show]);

  const newScript = useCallback(() => {
    void show({ name: '', opened: null, text: '' });
  }, [show]);

  const run = useCallback(async () => {
    if (panel.getState().request !== null || panel.getState().stop) return;
    const source = getSource();
    if (language === 'js' && panel.getState().extension) return runExtension(source);
    const answer = rizin.runScript(source, language);
    panel.setState({ request: answer.id, shown: 'output', outcome: '', result: null });
    let output: string;
    let outcome = '';
    try {
      const result = await answer;
      const text = stripAnsi(result.output);
      output = result.error ? `${text}${text ? '\n' : ''}Error: ${result.error}` : text || '(no output)';
      outcome = outcomeOf(result);
    } catch (error) {
      output = `The script did not finish. ${error instanceof Error ? error.message : String(error)}`;
    }
    panel.setState({ output, outcome, request: null });
  }, [getSource, language, panel, rizin, runExtension]);

  const undo = useCallback(async () => {
    setUndoing(true);
    try {
      await rizin.undoScript();
      panel.setState({ outcome: 'Script changes undone.' });
    } catch (error) {
      toast.error('Script changes not undone', { description: error instanceof Error ? error.message : String(error) });
    } finally {
      setUndoing(false);
    }
  }, [panel, rizin]);

  const save = useCallback(() => {
    attempt('Script not saved', () => {
      const text = getSource();
      const { name, opened } = panel.getState();
      const script = upsertScript(name, text, opened);
      panel.setState({ name: script.name, opened: script, text, edited: false });
      const kept = opened && opened.id !== script.id
        ? `“${opened.name}” changed since you opened it. Both versions are kept.`
        : script.name !== (name.trim() || 'Untitled') && 'Another script already has that name.';
      if (kept) toast.success(`Saved as “${script.name}”`, { description: kept });
      else toast.success(store === useScriptStore && useScriptStore.persist ? 'Script saved' : 'Saved for this tab only');
    }, ' The text is still in the editor. Download it to keep a copy.');
  }, [getSource, panel, upsertScript, store]);

  runRef.current = run;
  saveRef.current = save;

  // the text stays in the editor, so undo only has to bring the entry back.
  const remove = useCallback((script: SavedScript) => {
    attempt('Script not deleted', () => {
      const restore = deleteScript(script);
      toast(`Deleted “${script.name}”`, {
        action: { label: 'Undo', onClick: () => attempt('Script not restored', restore) },
      });
    });
  }, [deleteScript]);

  const handleUpload = useCallback(async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      // the editor holds \n for every line end.
      const text = (await file.text()).replace(/\r\n?/g, '\n');
      void show({ name: file.name, opened: null, text });
    } catch (error) {
      toast.error('Could not read ' + file.name, { description: error instanceof Error ? error.message : String(error) });
    }
  }, [show]);

  const download = useCallback(() => {
    const blob = new Blob([getSource()], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = (name.trim() || 'script') + (languageOf(name) === 'js' ? '' : name.includes('.') ? '' : '.rz');
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }, [getSource, name]);

  return (
    <div className={cn('flex h-full bg-background overflow-hidden', className)}>
      <aside aria-label="Saved scripts" className="flex w-48 shrink-0 flex-col border-r border-border bg-muted/20">
        <div className="flex h-9 items-center justify-between border-b border-border px-3">
          <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Saved</span>
          <button onClick={newScript} className="rounded p-1 hover:bg-accent" title="New script">
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
        <ScrollArea className="flex-1">
          <div className="p-1">
            {scripts.length === 0 ? (
              <p className="p-3 text-[11px] italic text-muted-foreground">No saved scripts</p>
            ) : (
              scripts.map((script) => (
                <div
                  key={script.id}
                  className={cn(
                    'group flex items-center rounded pr-2 text-xs',
                    opened?.id === script.id ? 'bg-primary/15 text-foreground' : 'hover:bg-accent/50 text-muted-foreground'
                  )}
                >
                  <button
                    onClick={() => loadScript(script)}
                    aria-current={opened?.id === script.id}
                    className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-2 py-1.5 text-left"
                  >
                    <FileCode className="h-3 w-3 shrink-0" />
                    <span className="truncate" title={script.name}>{script.name}</span>
                  </button>
                  <button
                    onClick={(event) => {
                      const row = event.currentTarget.parentElement;
                      const next = row?.nextElementSibling ?? row?.previousElementSibling;
                      next?.querySelector('button')?.focus();
                      remove(script);
                    }}
                    className="shrink-0 opacity-0 hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
                    aria-label={`Delete ${script.name}`}
                    title="Delete"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))
            )}
          </div>
        </ScrollArea>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-2 border-b border-border bg-muted/30 px-3">
          <Input
            value={name}
            onChange={(e) => panel.setState({ name: e.target.value })}
            aria-label="Script name"
            placeholder="script.rz"
            className="h-6 min-w-[5rem] max-w-[180px] flex-1 text-[11px]"
          />
          <span className="rounded bg-secondary px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-secondary-foreground">
            {language === 'js' ? 'JavaScript' : 'Rizin'}
          </span>
          <div className="flex-1" />
          <input ref={uploadRef} type="file" accept=".rz,.js,text/plain" className="hidden" onChange={handleUpload} />
          <Button size="sm" variant="ghost" onClick={() => uploadRef.current?.click()} title="Upload script">
            <Upload className="h-3.5 w-3.5" />
          </Button>
          <Button size="sm" variant="ghost" onClick={download} title="Download script">
            <Download className="h-3.5 w-3.5" />
          </Button>
          <Button size="sm" variant="ghost" onClick={save} title="Save (Ctrl/Cmd+S)">
            <Save className="mr-1 h-3.5 w-3.5" /> Save
          </Button>
          <span className="text-[10px] text-muted-foreground">{rizin.isWriteMode ? 'Editing unlocked' : 'Editing locked'}</span>
          <Button size="sm" onClick={() => void run()} loading={running} title="Run (Ctrl/Cmd+Enter)">
            <Play className="mr-1 h-3.5 w-3.5" /> Run
          </Button>
          {running && (
            <Button size="sm" variant="outline" disabled={step === 'wait'}
              onClick={() => stop ? stop() : step === 'ask' ? rizin.stop(request!) : onRestart()}>
              <Square className="mr-1 h-3.5 w-3.5" /> {step === 'ask' ? 'Stop' : step === 'wait' ? 'Stopping…' : 'Restart engine'}
            </Button>
          )}
        </div>
        {language === 'js' && (
          <p role="note" className="shrink-0 border-b border-border bg-muted/20 px-3 py-1.5 text-[11px] text-muted-foreground">
            {extension ? 'This extension runs apart from the page. It cannot reach the network, and it gets from this project only what its @access line names.'
              : 'JavaScript is trusted code here. It has the same access as this page, including the network and every project stored in this browser. Run only scripts you trust.'}
          </p>
        )}

        <div ref={editorParentRef} className="min-h-[9rem] flex-1 overflow-hidden text-sm" />

        <div className={cn('flex min-h-[7rem] shrink-0 flex-col border-t border-border', table ? 'h-[60%]' : 'h-[36%]')}>
          <div className="flex min-h-6 flex-wrap items-center gap-x-3 bg-muted/20 px-3">
            {([['output', 'Output'], ['api', 'API']] as const).map(([part, title]) => (
              <button key={part} aria-pressed={shown === part} onClick={() => panel.setState({ shown: part })}
                className={cn('text-[10px] font-medium uppercase tracking-wider',
                  shown === part ? 'text-foreground' : 'text-muted-foreground hover:text-foreground')}>
                {title}
              </button>
            ))}
            <span role="status" className="flex-1 text-[10px] text-muted-foreground">
              {request === null ? outcome : first ? `Waiting for ${describeRequest(first)}.` : 'Running. Everything else waits until it ends.'}
            </span>
            {rizin.canUndoScript && !running && (
              <button onClick={() => void undo()} disabled={undoing} title="Go back to the project before the last script that changed it"
                className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground disabled:opacity-50">
                <Undo2 className="h-3 w-3" /> Undo script changes
              </button>
            )}
            {(output || result) && !running && shown === 'output' && (
              <button onClick={() => panel.setState({ output: '', result: null, outcome: '' })} className="text-[10px] text-muted-foreground hover:text-foreground">
                Clear
              </button>
            )}
          </div>
          {shown === 'output' && result && <ExtensionOutput result={result} controls={controls} />}
          {(!table || output) && (
            <ScrollArea className={table ? 'h-24 shrink-0 border-t border-border' : 'flex-1'}>
              {shown === 'api' ? <ScriptApi />
                : <pre tabIndex={0} role="region" aria-label="Script output" className="whitespace-pre-wrap break-words p-3 font-mono text-xs text-foreground">{output}</pre>}
            </ScrollArea>
          )}
        </div>
      </div>
      {question && <ExtensionDialog {...question} close={close} />}
    </div>
  );
}
