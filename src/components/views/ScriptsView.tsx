import { useStore } from 'zustand';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ChangeEvent } from 'react';
import { flushSync } from 'react-dom';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { EditorState, Compartment } from '@codemirror/state';
import { history, historyField, historyKeymap, defaultKeymap, indentWithTab } from '@codemirror/commands';
import { foldGutter, foldKeymap, bracketMatching, indentOnInput, syntaxTree } from '@codemirror/language';
import { autocompletion, completionKeymap } from '@codemirror/autocomplete';
import { openSearchPanel, searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { confirmed } from '@/lib/ask';
import { toast } from '@/lib/toast';
import { useScriptStore, useSettingsStore, type SavedScript } from '@/stores';
import { createTemporaryScript } from '@/stores/scriptStore';
import { describeText, scriptPanel, type ScriptPanel } from '@/stores/scriptPanel';
import { useExtension, useKept, useMedia } from '@/hooks';
import { useWidth } from '@/hooks/useWidth';
import { SHORT } from '@/lib/screens';
import { pageCommand } from '@/lib/shortcuts';
import { useTheme } from '@/providers';
import { cn, stripAnsi } from '@/lib/utils';
import { downloadBytes } from '@/lib/utils/download';
import { visibleText } from '@/lib/visibleText';
import { tabState } from '@/lib/utils/tabState';
import { completionSource, editorTheme, hiddenSigns, languageExtension, languageOf } from '@/lib/codemirror';
import { Button, Input, MenuButton, ScrollArea, Splitter } from '@/components/ui';
import { Ellipsis, Plus, X } from 'lucide-react';
import type { RizinInstance } from '@/lib/rizin';
import { describeRequest } from '@/lib/rizin/closing';
import { writtenText } from '@/components/terminal/commandNotes';
import type { ScriptResult } from '@/lib/rizin/scriptApi';
import type { TableControls } from '@/components/ui/DataTable';
import { ScriptApi } from './ScriptApi';
import { ExtensionDialog, ExtensionOutput } from './ScriptExtension';
import { ScriptOutput } from './ScriptOutput';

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
const icon = { size: 14, strokeWidth: 1.5, 'aria-hidden': true } as const;

const NARROW = 560;
// room for the list of calls beside the editor.
const WIDE = 960;
const LEAST = 15;

// javascript that cannot be read has no line of its own in every browser.
function brokenLine(state: EditorState): number | undefined {
  let line: number | undefined;
  syntaxTree(state).iterate({ enter: node => {
    if (node.type.isError) line ??= state.doc.lineAt(node.from).number;
    return line === undefined;
  } });
  return line;
}

function outcomeOf({ changed, unlocked, written }: ScriptResult) {
  const did = [changed && 'changed the project', unlocked && 'unlocked editing'].filter(Boolean);
  return [did.length && `This script ${did.join(' and ')}.`, written?.length && writtenText(written)].filter(Boolean).join(' ');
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
  const { name, opened, extension, output, result, outcome, line, shown, api, request, stop } = useStore(panel);
  const { run: runExtension, question, close } = useExtension(rizin, panel);
  const [undoing, setUndoing] = useState(false);
  const [, update] = useReducer((count: number) => count + 1, 0);
  useEffect(() => rizin.onStateChanged(update), [rizin]);
  const running = request !== null || stop !== null;
  const first = request !== null && rizin.ahead(request);
  const step = request !== null ? rizin.stopStep(request) : 'ask';
  const { terminalAutocompleteMinChars, terminalAutocompleteMaxResults } = useSettingsStore();
  const { resolvedThemeId, resolvedTheme } = useTheme();

  const box = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const low = useMedia(SHORT);
  // one part at a time.
  const single = low || (width > 0 && width < NARROW);
  const beside = !single && width >= WIDE;
  const [share, setShare] = useKept<number | null>('script-output', null);
  const editorParentRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const langCompartment = useRef(new Compartment());
  const themeCompartment = useRef(new Compartment());
  const completionCompartment = useRef(new Compartment());
  const uploadRef = useRef<HTMLInputElement>(null);

  const language = languageOf(name || '.rz');
  const table = !!result && 'rows' in result;
  const part = api ? 'api' : shown;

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
        hiddenSigns,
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
          // before the default keys, where mod-enter adds an empty line.
          { key: 'Mod-Enter', run: () => { runRef.current(); return true; } },
          { key: 'Mod-s', preventDefault: true, run: () => { saveRef.current(); return true; } },
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
          ...completionKeymap,
          ...foldKeymap,
          indentWithTab,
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
    panel.setState({ ...next, ...describeText(next.text, next.text), shown: 'script', api: beside && panel.getState().api });
    // a new state, so undo cannot bring one script's text into another.
    viewRef.current?.setState(editorState(next.text));
  }, [beside, editorState, panel]);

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
    panel.setState({ line: null, api: beside && panel.getState().api });
    if (language === 'js' && panel.getState().extension) return runExtension(source);
    const answer = rizin.runScript(source, language);
    panel.setState({ request: answer.id, shown: 'output', outcome: '', result: null });
    let output: string;
    let outcome = '';
    let line: number | undefined;
    let locked = false;
    try {
      const result = await answer;
      locked = !!result.locked;
      const text = stripAnsi(result.output);
      output = result.error ? `${text}${text ? '\n' : ''}Error: ${result.error}` : text || '(no output)';
      outcome = outcomeOf(result);
      const state = viewRef.current?.state;
      // the text may have changed since.
      if (state?.doc.toString() === source) line = result.line ?? (result.error && language === 'js' ? brokenLine(state) : undefined);
    } catch (error) {
      output = `The script did not finish. ${error instanceof Error ? error.message : String(error)}`;
    }
    panel.setState({ output, outcome, line: line ?? null, request: null });
    if (!locked || !await confirmed('Unlock editing to run this script?', {
      accept: 'Unlock and run', text: 'It changes bytes of the file, which is open read-only. Nothing has changed so far.',
    })) return;
    try {
      await rizin.setWriteMode(true);
    } catch (error) {
      toast.error('Editing is still locked', { description: error instanceof Error ? error.message : String(error) });
      return;
    }
    runRef.current();
  }, [beside, getSource, language, panel, rizin, runExtension]);

  const findText = () => {
    flushSync(() => panel.setState({ shown: 'script', api: beside && api }));
    // the first call opens the field, the second one gives it the keyboard.
    openSearchPanel(viewRef.current!);
    openSearchPanel(viewRef.current!);
  };

  const goToLine = () => {
    flushSync(() => panel.setState({ shown: 'script', api: beside && api }));
    const view = viewRef.current!;
    const { from, to } = view.state.doc.line(line!);
    view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) });
    view.focus();
  };

  // a part that goes away takes the focus with it.
  useEffect(() => {
    const at = document.activeElement?.closest('[data-part]');
    if (single && at && box.current!.contains(at) && !at.getClientRects().length) box.current!.querySelector<HTMLElement>('[role=group] [aria-pressed=true]')?.focus();
  }, [single, part]);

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
    const file = name.trim() || 'script';
    downloadBytes(new TextEncoder().encode(getSource()), file.includes('.') ? file : file + '.rz');
  }, [getSource, name]);

  const hides = (...parts: (typeof part)[]) => single && !parts.includes(part) && 'hidden';
  const height = share ?? (table ? 60 : 36);

  const calls = (
    <section aria-label="Calls of a script" data-part="" className={cn('flex flex-col', single ? 'min-h-0 flex-1' : beside ? 'w-[420px] shrink-0 border-l border-rule' : 'shrink-0')}
      style={single || beside ? undefined : { height: height + '%' }}>
      {!single && (
        <div className="flex min-h-8 shrink-0 items-center justify-between border-b border-rule bg-chrome pl-3 pr-1">
          <h3 className="font-semibold">API</h3>
          <Button variant="ghost" size="icon-sm" aria-label="Close API" title="Close API" onClick={() => panel.setState({ api: false })}><X {...icon} /></Button>
        </div>
      )}
      <ScrollArea className="min-h-0 flex-1"><ScriptApi /></ScrollArea>
    </section>
  );

  return (
    <div ref={box} className={cn('flex h-full flex-col overflow-hidden bg-sheet text-sm', className)}>
      <div className="flex shrink-0 items-center gap-1 border-b border-rule bg-chrome px-2 py-1">
        <Input
          value={name}
          onChange={(e) => panel.setState({ name: e.target.value })}
          onKeyDown={event => {
            if (pageCommand(event.nativeEvent) !== 'save') return;
            event.preventDefault();
            save();
          }}
          data-saves=""
          aria-label="Script name"
          placeholder="script.rz"
          className="sm min-w-16 max-w-[200px] flex-1 font-mono text-xs"
        />
        {!single && <span className="px-1 text-ink-2">{language === 'js' ? 'JavaScript' : 'Rizin'}</span>}
        <span className="flex-1" />
        {!single && <span className="truncate px-1 text-ink-2">{rizin.isWriteMode ? 'Editing unlocked' : 'Editing locked'}</span>}
        <input ref={uploadRef} type="file" accept=".rz,.js,text/plain" className="hidden" onChange={handleUpload} />
        <MenuButton label="More for scripts" entries={() => [
          { label: 'Upload script', run: () => uploadRef.current?.click() },
          { label: 'Download script', run: download },
        ]}>
          {props => <Button variant="ghost" size="icon-sm" title="More for scripts" {...props}><Ellipsis {...icon} /></Button>}
        </MenuButton>
        {!single && <Button size="sm" variant="ghost" aria-pressed={api} onClick={() => panel.setState({ api: !api })} title="The calls that a script has">API</Button>}
        <Button data-find="" size="sm" variant="ghost" onClick={findText} title="Find in the script">Find</Button>
        <Button size="sm" variant="ghost" onClick={save} title="Save (Ctrl/Cmd+S)">Save</Button>
        {running && (
          <Button size="sm" variant="outline" disabled={step === 'wait'}
            onClick={() => stop ? stop() : step === 'ask' ? rizin.stop(request!) : onRestart()}>
            {step === 'ask' ? 'Stop' : step === 'wait' ? 'Stopping…' : 'Restart engine'}
          </Button>
        )}
        <Button size="sm" onClick={() => void run()} loading={running} title="Run (Ctrl/Cmd+Enter)">Run</Button>
      </div>
      {single && (
        <div role="group" aria-label="Part of this view" className="flex shrink-0 border-b border-rule px-1">
          {([['list', 'Saved'], ['script', 'Script'], ['output', 'Output'], ['api', 'API']] as const).map(([id, title]) => (
            <button key={id} type="button" aria-pressed={part === id}
              onClick={() => panel.setState(id === 'api' ? { api: true } : { shown: id, api: false })}
              className={cn('h-control border-b-2 border-transparent px-2.5 focus-visible:-outline-offset-2', part === id ? 'border-ink font-semibold' : 'text-ink-2 hover:text-ink')}>
              {title}
            </button>
          ))}
        </div>
      )}
      {language === 'js' && (
        <p role="note" className={cn('shrink-0 border-b border-rule px-3 py-1 text-xs text-ink-2', hides('script'))}>
          {extension ? 'This extension runs apart from the page. It cannot reach the network, and it gets from this project only what its @access line names.'
            : 'JavaScript is trusted code here. It has the same access as this page, including the network and every project stored in this browser. Run only scripts you trust.'}
        </p>
      )}

      <div className="flex min-h-0 flex-1">
        <aside aria-label="Saved scripts" data-part="" className={cn('flex shrink-0 flex-col bg-chrome', single ? 'flex-1' : 'w-44 border-r border-rule', hides('list'))}>
          <div className="flex shrink-0 items-center justify-between py-0.5 pl-3 pr-1">
            <h3 className="font-semibold">Saved</h3>
            <Button variant="ghost" size="icon-sm" onClick={newScript} title="New script"><Plus {...icon} /></Button>
          </div>
          <ScrollArea className="flex-1 pb-2">
            {scripts.length === 0 && <p className="px-3 py-1 text-ink-2">No saved scripts. Save keeps the text of the editor here.</p>}
            {scripts.map(script => {
              const current = opened?.id === script.id;
              return (
                <div key={script.id} className={cn('group flex h-row items-stretch pointer-coarse:h-11', current ? 'bg-ink text-sheet' : 'hover:bg-line')}>
                  <button type="button" onClick={() => loadScript(script)} aria-current={current} translate="no"
                    className="min-w-0 flex-1 truncate pl-3 text-left focus-visible:-outline-offset-2" title={visibleText(script.name)}>
                    {visibleText(script.name)}
                  </button>
                  <button
                    type="button"
                    onClick={(event) => {
                      const row = event.currentTarget.parentElement;
                      const next = row?.nextElementSibling ?? row?.previousElementSibling;
                      next?.querySelector('button')?.focus();
                      remove(script);
                    }}
                    className="shrink-0 px-2 text-xs opacity-0 focus:opacity-100 focus-visible:-outline-offset-2 group-hover:opacity-100 pointer-coarse:px-3 pointer-coarse:opacity-100 [@media(hover:none)]:opacity-100"
                    aria-label={`Delete ${visibleText(script.name)}`}
                  >
                    Delete
                  </button>
                </div>
              );
            })}
          </ScrollArea>
        </aside>

        <div ref={column} className={cn('flex min-w-0 flex-1 flex-col', hides('script', 'output', 'api'))}>
          <div ref={editorParentRef} data-part="" className={cn('min-h-16 flex-1 overflow-hidden', hides('script'))} />
          {!single && <Splitter label="Resize output" size={Math.round(height)} min={LEAST} max={100 - LEAST} pane="below" step={2}
            scale={() => column.current!.clientHeight / 100} onSize={setShare} onReset={() => setShare(null)} />}
          {(!api || beside) && (
            <section aria-label="Output of the script" data-part="" className={cn('flex shrink-0 flex-col', single && 'min-h-0 flex-1', hides('output'))}
              style={single ? undefined : { height: height + '%' }}>
              <div className="flex min-h-8 shrink-0 flex-wrap items-center gap-x-1 border-b border-rule bg-chrome pl-3 pr-1">
                {!single && <h3 className="mr-2 font-semibold">Output</h3>}
                <span role="status" className="min-w-0 flex-1 text-ink-2">
                  {request === null ? outcome : first ? `Waiting for ${describeRequest(first)}.` : 'Running. Everything else waits until it ends.'}
                </span>
                {line !== null && !running && <Button size="sm" variant="ghost" onClick={goToLine}>Go to line {line}</Button>}
                {rizin.canUndoScript && !running && (
                  <Button size="sm" variant="ghost" onClick={() => void undo()} disabled={undoing} title="Go back to the project before the last script that changed it">
                    Undo script changes
                  </Button>
                )}
                {(output || result) && !running && (
                  <Button size="sm" variant="ghost" onClick={() => panel.setState({ output: '', result: null, outcome: '', line: null })}>Clear</Button>
                )}
              </div>
              {result && <ExtensionOutput result={result} controls={controls} />}
              {(!table || output) && (
                <ScrollArea className={table ? 'h-24 shrink-0 border-t border-rule' : 'min-h-0 flex-1'}><ScriptOutput text={output} /></ScrollArea>
              )}
            </section>
          )}
          {api && !beside && calls}
        </div>
        {api && beside && calls}
      </div>
      {question && <ExtensionDialog {...question} close={close} />}
    </div>
  );
}
