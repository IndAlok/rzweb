import type { StartRun } from '../../../mcp/src/startOptions';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Terminal, type ITheme } from '@xterm/xterm';
import { downloadBytes } from '@/lib/utils/download';
import type { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';

import { useSettingsStore, useSessionStore, useTabStore } from '@/stores';
import { createTemporarySession, projectSession } from '@/stores/sessionStore';
import { confirmed } from '@/lib/ask';
import { composes, copiesOrPastes, findKey } from '@/lib/shortcuts';
import { useMessages } from '@/lib/toast';
import { codeFontFamily } from '@/lib/appearance';
import { cn, cssVarHex, plainText } from '@/lib/utils';
import { tabState } from '@/lib/utils/tabState';
import { useTheme } from '@/providers';
import { useReducedMotion } from '@/hooks';
import { ArrowUp, ArrowDown, ArrowLeft, ArrowRight, X } from 'lucide-react';
import { markText, useCommandMarks } from '@/lib/rizin/commandMarks';
import type { RizinInstance } from '@/lib/rizin';
import { Button } from '@/components/ui';
import { engineWords } from '@/lib/rizin/projectCard';
import { headLine } from '@/components/views/headLook';
import { PasteDialog } from './PasteDialog';
import { pastedCommands } from './pastedCommands';
import { SteadyFit } from './fit';
import { TerminalSession } from './session';

// the colours of the terminal come from the css variables of the theme.
function readTerminalTheme(): ITheme {
  const c = cssVarHex;
  return {
    background: c('--sheet'),
    foreground: c('--ink'),
    cursor: c('--ink'),
    cursorAccent: c('--sheet'),
    selectionBackground: c('--ink'),
    selectionForeground: c('--sheet'),
    selectionInactiveBackground: c('--ink-2'),
    black: c('--rule'),
    red: c('--danger'),
    green: c('--text'),
    yellow: c('--data'),
    blue: c('--func'),
    magenta: c('--ext'),
    cyan: c('--lib'),
    white: c('--ink-2'),
    brightBlack: c('--ink-3'),
    brightRed: c('--flow'),
    brightGreen: c('--text'),
    brightYellow: c('--data'),
    brightBlue: c('--func'),
    brightMagenta: c('--ext'),
    brightCyan: c('--lib'),
    brightWhite: c('--ink'),
  };
}

const contrastNow = () => document.documentElement.dataset.theme?.startsWith('contrast') ? 7 : 4.5;

// marks every match, which is also what makes the addon count them.
const findOptions = () => ({
  caseSensitive: false,
  decorations: {
    matchBackground: cssVarHex('--line'), matchBorder: cssVarHex('--edge'), matchOverviewRuler: cssVarHex('--edge'),
    activeMatchBackground: cssVarHex('--ink'), activeMatchColorOverviewRuler: cssVarHex('--ink'),
  },
});

export interface RizinTerminalRef {
  terminal: Terminal | null;
  fitAddon: FitAddon | null;
  searchAddon: SearchAddon | null;
  sendInput: (input: string) => void;
  search: (term: string) => void;
  clearTerminal: () => void;
  focus: () => void;
}

interface RizinTerminalProps {
  rizin: RizinInstance | null;
  className?: string;
  onReady?: () => void;
  pendingCommand?: string | null;
  onPendingCommandConsumed?: () => void;
  // what the file was opened with.
  starting?: StartRun;
  onStarted?: () => void;
  // text for the line, without running it.
  draft?: string;
  onDraftConsumed?: () => void;
  // asks whether to restart the engine, for a command that nothing else ends.
  onRestart?: () => void;
  onOpenScript?: (text: string) => void;
  // `q` leaves the file as its tab does.
  onClose?: () => void;
  // the head of the pane around the tools. without one they get a line of their own.
  head?: (tools: ReactNode) => ReactNode;
}

// what an on-screen keyboard does not have.
const TOUCH_KEYS = [
  ['Tab', '\t', null], ['Up', '\x1b[A', ArrowUp], ['Down', '\x1b[B', ArrowDown], ['Left', '\x1b[D', ArrowLeft], ['Right', '\x1b[C', ArrowRight],
  ['Ctrl-C', '\x03', null],
] as const;

const tabOf = tabState(() => ({ session: new TerminalSession(), history: createTemporarySession() }));

const dim = (text: string) => `\x1b[90m${text}\x1b[0m`;

// the terminal itself breaks a line in the middle of a word.
const wrapped = (text: string, columns: number) => text.replace(new RegExp(`(.{1,${columns}})(?: |$)`, 'g'), '$1\n').trimEnd().split('\n');

function greeting({ analysis, currentFile }: RizinInstance, columns: number) {
  const file = plainText(currentFile?.name || 'No file');
  const kind = engineWords(analysis?.info)?.filter(Boolean).join(', ');
  return [file + (kind ? dim(', ' + kind) : ''), ...wrapped('afl lists functions, pdf shows one, ? explains commands, ?*~word finds one.', columns).map(dim), ''];
}

// chromium without a graphics card draws webgl with swiftshader, several times slower than plain rows.
let software: boolean | undefined;
function drawsInSoftware() {
  if (software === undefined) {
    const gl = document.createElement('canvas').getContext('webgl2');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    software = !!info && /swiftshader/i.test(gl!.getParameter(info.UNMASKED_RENDERER_WEBGL));
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }
  return software;
}

function transcript(term: Terminal) {
  const buffer = term.buffer.active;
  const lines: string[] = [];
  for (let i = 0; i < buffer.length; i++) {
    const line = buffer.getLine(i);
    if (!line) continue;
    if (line.isWrapped && lines.length) lines[lines.length - 1] += line.translateToString(true);
    else lines.push(line.translateToString(true));
  }
  return lines.join('\n').trimEnd() + '\n';
}

// xterm draws what it prints, so a screen reader gets it only in that mode.
function describe({ textarea, options }: Terminal) {
  if (options.screenReaderMode) textarea?.removeAttribute('aria-description');
  else textarea?.setAttribute('aria-description', 'What the terminal prints is not read out. Turn on Screen reader mode under Terminal in the settings.');
}

// the file can have written the address, and a click can go wrong.
async function visit(address: string) {
  if (await confirmed('Open this address in a new window?', {
    text: address + '\n\nIt stands in the output and can come from the file. The site there sees your network address.', accept: 'Open',
  })) window.open(address, '_blank', 'noopener,noreferrer');
}

export const RizinTerminal = forwardRef<RizinTerminalRef, RizinTerminalProps>(
  ({ rizin, className, onReady, pendingCommand, onPendingCommandConsumed, starting, onStarted, draft, onDraftConsumed, onRestart, onOpenScript, onClose, head }, ref) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const terminalRef = useRef<Terminal | null>(null);
    const fitAddonRef = useRef<FitAddon | null>(null);
    const searchAddonRef = useRef<SearchAddon | null>(null);
    const [, changed] = useReducer((count: number) => count + 1, 0);
    const tab = useMemo(() => rizin && tabOf(rizin), [rizin]);
    const session = tab?.session;

    const { terminalFontSize, terminalScrollback, terminalScreenReader, terminalHistory, codeFont } = useSettingsStore();
    const reducedMotion = useReducedMotion();
    const options = useMemo(() => ({
      cursorBlink: !reducedMotion,
      scrollback: terminalScrollback,
      fontSize: terminalFontSize,
      fontFamily: codeFontFamily(codeFont),
      screenReaderMode: terminalScreenReader,
    }), [reducedMotion, terminalScrollback, terminalFontSize, terminalScreenReader, codeFont]);
    const { resolvedThemeId } = useTheme();

    const project = useTabStore((state) => state.tabs.find(({ file }) => file.tab === rizin?.currentFile?.tab)?.file);
    const history = useMemo(() => {
      if (!project || project.temporary) return tab?.history;
      return terminalHistory === 'shared' ? useSessionStore : projectSession(project.id);
    }, [tab, terminalHistory, project]);

    // the open terminal reads these when it needs them, so a new value does not reconnect it.
    const latest = useRef({ options, history, session, onRestart, onReady, onClose });
    useLayoutEffect(() => {
      latest.current = { options, history, session, onRestart, onReady, onClose };
    });
    // the engine turns to a waiting command without a word to the session.
    useLayoutEffect(() => rizin?.onStateChanged(changed), [rizin]);

    const [searchOpen, setSearchOpen] = useState(false);
    const [searchValue, setSearchValue] = useState('');
    const [found, setFound] = useState({ resultIndex: -1, resultCount: 0 });
    const [terminalReady, setTerminalReady] = useState(false);
    const [pasted, setPasted] = useState<{ text: string; commands: string[] } | null>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);

    const runTerminalFind = useCallback((direction: 1 | -1) => {
      const addon = searchAddonRef.current;
      if (!addon || !searchValue) return;
      if (direction === 1) addon.findNext(searchValue, findOptions());
      else addon.findPrevious(searchValue, findOptions());
    }, [searchValue]);

    const closeTerminalFind = useCallback(() => {
      setSearchOpen(false);
      setSearchValue('');
      searchAddonRef.current?.clearDecorations();
      terminalRef.current?.focus();
    }, []);

    useImperativeHandle(ref, () => ({
      terminal: terminalRef.current,
      fitAddon: fitAddonRef.current,
      searchAddon: searchAddonRef.current,
      sendInput: (input: string) => { session?.submit(input); },
      search: (term: string) => { searchAddonRef.current?.findNext(term); },
      clearTerminal: () => { session?.clear(); },
      focus: () => { terminalRef.current?.focus(); },
    }));

    // the terminal stays when another file is shown. safari and webkit take several frames to open one.
    useLayoutEffect(() => {
      let disposed = false;
      let setupFrame = 0;
      let fitFrame = 0;
      let term: Terminal | null = null;
      let webglAddon: WebglAddon | null = null;
      let resizeObserver: ResizeObserver | null = null;

      const setup = () => {
        if (disposed) return;
        const container = containerRef.current;
        if (!container) return;

        // xterm computes no sizes in an empty container, so it opens after the layout.
        if (container.clientWidth === 0 || container.clientHeight === 0) {
          setupFrame = requestAnimationFrame(setup);
          return;
        }

        const opened = new Terminal({
          ...latest.current.options,
          convertEol: true,
          theme: readTerminalTheme(),
          // the engine picks its own colors, which can be too faint for the theme.
          minimumContrastRatio: contrastNow(),
          allowProposedApi: true,
        });
        term = opened;

        const fitAddon = new SteadyFit();
        const searchAddon = new SearchAddon();
        opened.loadAddon(fitAddon);
        opened.loadAddon(searchAddon);
        searchAddon.onDidChangeResults(setFound);
        opened.loadAddon(new WebLinksAddon((_, address) => void visit(address)));

        opened.open(container);
        // in a taller box the browser moves the scroll position. xterm takes that for scrolling up and stops following the output.
        const viewport = container.querySelector('.xterm-viewport')!;
        viewport.addEventListener('scroll', () => {
          if (viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 1) opened.scrollToBottom();
        });

        // tab completes, so shift+tab or esc and then tab moves the focus out.
        let leaving = false;
        opened.attachCustomKeyEventHandler((event) => {
          if (event.type !== 'keydown') return true;
          if (findKey(event)) {
            event.preventDefault();
            setSearchOpen(true);
            return false;
          }
          if (copiesOrPastes(event, opened.hasSelection())) return false;
          const leaves = event.key === 'Tab' && (leaving || event.shiftKey);
          const { session } = latest.current;
          leaving = event.key === 'Escape' && !session?.completion;
          // nothing waits for this key here, so it closes the newest message.
          return !leaves && !(leaving && !session?.waits && useMessages.getState().notices.length);
        });

        if (!drawsInSoftware()) try {
          webglAddon = new WebglAddon();
          webglAddon.onContextLoss(() => {
            try { webglAddon?.dispose(); } catch { /* already torn down */ }
            webglAddon = null;
          });
          opened.loadAddon(webglAddon);
        } catch {
          // the terminal draws without webgl.
          webglAddon = null;
        }

        fitAddon.fit();

        describe(opened);
        terminalRef.current = opened;
        fitAddonRef.current = fitAddon;
        searchAddonRef.current = searchAddon;

        const refit = () => {
          cancelAnimationFrame(fitFrame);
          fitFrame = requestAnimationFrame(() => {
            if (disposed || !container.isConnected) return;
            try {
              fitAddon.fit();
            } catch {
              // the layout is not settled yet.
            }
          });
        };
        resizeObserver = new ResizeObserver(refit);
        resizeObserver.observe(container);
        // the session listens before a key can come.
        flushSync(() => setTerminalReady(true));
      };

      setupFrame = requestAnimationFrame(setup);

      return () => {
        disposed = true;
        cancelAnimationFrame(setupFrame);
        cancelAnimationFrame(fitFrame);
        resizeObserver?.disconnect();
        // xterm 5.5 draws what was written in the next frame, which nothing can cancel. the renderer goes after it.
        const previous = term;
        if (previous) {
          previous.element?.remove();
          previous.write('', () => requestAnimationFrame(() => setTimeout(() => {
            try { previous.dispose(); } catch { /* GPU context already lost. */ }
          })));
        }
        terminalRef.current = null;
        fitAddonRef.current = null;
        searchAddonRef.current = null;
        setTerminalReady(false);
      };
    }, []);

    useLayoutEffect(() => {
      const term = terminalRef.current;
      if (!term || !terminalReady) return;
      // in the order of what is written, so nothing of the file before comes after it.
      term.write('\x1bc');
      const followed: { dispose: () => void }[] = [];
      if (rizin && session) {
        const first = session.attach({
          term,
          engine: rizin,
          history: () => latest.current.history?.getState().commandHistory ?? [],
          remember: (command) => latest.current.history?.getState().addToHistory(command),
          forget: () => latest.current.history?.getState().clearHistory(),
          stored: () => !rizin.temporary,
          close: () => latest.current.onClose?.(),
          completion: () => {
            const { terminalAutocompleteMinChars, terminalAutocompleteMaxResults } = useSettingsStore.getState();
            return { minChars: terminalAutocompleteMinChars, maxResults: terminalAutocompleteMaxResults };
          },
          restart: () => latest.current.onRestart?.(),
          changed,
        });
        if (first) session.print(greeting(rizin, term.cols));
        // the prompt names the address, which the page moves too.
        followed.push(term.onData((data) => session.key(data)), term.onResize(() => session.draw()), { dispose: rizin.onStateChanged(() => session.draw()) });
      } else {
        term.writeln('The engine is not ready yet.');
      }
      latest.current.onReady?.();

      return () => {
        for (const listener of followed) listener.dispose();
        session?.detach();
        setSearchOpen(false);
        setSearchValue('');
        setPasted(null);
        searchAddonRef.current?.clearDecorations();
      };
    }, [rizin, session, terminalReady]);

    useEffect(() => {
      const term = terminalRef.current;
      if (!term || !terminalReady) return;
      term.options.theme = readTerminalTheme();
      term.options.minimumContrastRatio = contrastNow();
    }, [resolvedThemeId, terminalReady]);

    useEffect(() => {
      const term = terminalRef.current;
      if (!term || !terminalReady) return;
      Object.assign(term.options, options);
      describe(term);
      fitAddonRef.current?.fit();
      // what was drawn before the font arrived stays in the glyph cache.
      void document.fonts.load(`${options.fontSize}px ${options.fontFamily}`).then(() => {
        if (terminalRef.current === term) term.clearTextureAtlas();
      });
    }, [options, terminalReady]);

    // run a cmd pushed from the cmd palette as if typed at the prompt.
    useEffect(() => {
      if (!terminalReady || !session || !pendingCommand) return;
      session.submit(pendingCommand);
      onPendingCommandConsumed?.();
    }, [terminalReady, session, pendingCommand, onPendingCommandConsumed]);

    useEffect(() => {
      if (!terminalReady || !session || !starting) return;
      session.start(starting);
      onStarted?.();
    }, [terminalReady, session, starting, onStarted]);

    useEffect(() => {
      if (!terminalReady || !session || !draft) return;
      session.replace(session.cursor, session.cursor, draft);
      terminalRef.current?.focus();
      onDraftConsumed?.();
    }, [terminalReady, session, draft, onDraftConsumed]);

    useEffect(() => {
      if (searchOpen) searchInputRef.current?.focus();
    }, [searchOpen]);

    useEffect(() => {
      if (fitAddonRef.current) {
        setTimeout(() => {
          try {
            fitAddonRef.current?.fit();
          } catch {
            // the panes are not settled yet.
          }
        }, 0);
      }
    }, [className]);

    const completion = session?.completion;
    // the list stands beside the line that is typed and never on it.
    const list = useCallback((node: HTMLDivElement | null) => {
      const term = terminalRef.current;
      const box = containerRef.current;
      if (!node || !term || !box) return;
      const row = box.clientHeight / term.rows;
      const line = term.buffer.active.cursorY;
      if (line * 2 > term.rows) node.style.bottom = (term.rows - line) * row + 4 + 'px';
      else node.style.top = (line + 1) * row + 4 + 'px';
    }, []);
    const catalog = completion ? rizin?.getCommandCatalog() : undefined;
    const { marks, problem } = useCommandMarks(!!completion);
    const chosen = completion?.options[completion.selected];
    const chosenMark = chosen !== undefined && catalog?.[chosen] && marks.get(chosen);

    const screen = (
      <div className="relative min-h-[60px] flex-1">
        <div ref={containerRef} translate="no" className="h-full w-full" onPasteCapture={event => {
          const text = event.clipboardData.getData('text/plain');
          if (!/[\r\n]/.test(text)) return;
          event.preventDefault();
          event.stopPropagation();
          const commands = pastedCommands(text);
          if (commands.length > 1) setPasted({ text, commands });
          else terminalRef.current?.paste(commands.join());
        }} onCopy={() => terminalRef.current?.clearSelection()} />
        {pasted && (
          <PasteDialog commands={pasted.commands} close={() => setPasted(null)}
            run={() => session?.submit(...pasted.commands)}
            insert={() => terminalRef.current?.paste(pasted.commands.join('; '))}
            openScript={() => onOpenScript?.(pasted.text)} />
        )}
        {session && completion && (
          <div ref={list} className="absolute left-2 z-10 flex max-h-[45%] w-[40rem] max-w-[calc(100%-1rem)] flex-col rounded border border-edge bg-raised text-ink shadow-md">
            <div role="listbox" aria-label="Completions" className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1">
              {completion.options.map((option, index) => {
                const isSelected = index === completion.selected;
                const help = catalog?.[option];
                const mark = help && marks.get(option);
                return (
                  <div
                    key={`${option}-${index}`}
                    role="option"
                    aria-selected={isSelected}
                    ref={isSelected ? (row) => row?.scrollIntoView({ block: 'nearest' }) : undefined}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      session.accept(index);
                    }}
                    className={cn('flex min-h-[var(--row)] cursor-default items-center gap-3 px-3 text-xs', isSelected ? 'block-cursor bg-ink text-sheet' : 'hover:bg-line')}
                  >
                    <span translate="no" className="max-w-[60%] shrink-0 truncate font-mono">{option}{help?.args && <span className={isSelected ? '' : 'text-ink-3'}> {help.args}</span>}</span>
                    <span className={cn('min-w-0 truncate', !isSelected && 'text-ink-2')}>{help?.summary || help?.description}</span>
                    {mark && <span className={cn('ml-auto shrink-0', !isSelected && 'text-ink-3')}>{mark.status}</span>}
                  </div>
                );
              })}
            </div>
            {(chosenMark || problem) && <p className="shrink-0 border-t border-rule px-3 py-1 text-xs text-ink-2">{chosenMark ? markText(chosen!, chosenMark) : problem}</p>}
            <p className="shrink-0 border-t border-rule px-3 py-1 text-xs text-ink-3">
              {completion.options.length === 1 ? '1 match' : completion.options.length + ' matches'}. Tab completes, up and down choose one for Enter.
            </p>
          </div>
        )}
      </div>
    );

    const tools = <>
      <span className="mr-auto min-w-0 truncate text-xs tabular-nums text-ink-3">{session?.busy ? session.activity : session?.elapsed != null && session.elapsed + ' ms'}</span>
      <Button data-find="" variant="ghost" size="sm" className="shrink-0 px-2 text-ink-2" onClick={() => {
        setSearchOpen(true);
        searchInputRef.current?.focus();
      }}>Find</Button>
      <Button variant="ghost" size="sm" className="shrink-0 px-2 text-ink-2" onClick={() => {
        const term = terminalRef.current;
        if (term) downloadBytes(new TextEncoder().encode(transcript(term)), 'terminal.txt');
      }}>Save transcript</Button>
    </>;

    return (
      <div className={cn('terminal-container flex flex-col', className)}>
        {head ? head(tools) : <div data-head="" className={cn(headLine, 'items-center gap-2 bg-sheet pl-3 pr-1')}>{tools}</div>}
        {searchOpen && (
          <div role="search" className={cn(headLine, 'bg-sheet pr-1')}>
            <input
              ref={searchInputRef}
              value={searchValue}
              spellCheck={false}
              onChange={(event) => {
                const value = event.target.value;
                setSearchValue(value);
                if (value) searchAddonRef.current?.findNext(value, { ...findOptions(), incremental: true });
                else searchAddonRef.current?.clearDecorations();
              }}
              onKeyDown={(event) => {
                if (composes(event.nativeEvent)) return;
                if (event.key === 'Enter') runTerminalFind(event.shiftKey ? -1 : 1);
                else if (event.key === 'Escape') closeTerminalFind();
                else return;
                event.preventDefault();
              }}
              aria-label="Find in terminal"
              placeholder="Find in terminal"
              className="min-w-0 flex-1 bg-transparent px-3 text-ink outline-none"
            />
            {searchValue && <span role="status" className="shrink-0 px-2 tabular-nums text-ink-3">
              {!found.resultCount ? 'No matches' : found.resultIndex < 0 ? found.resultCount.toLocaleString() + ' matches' : `${found.resultIndex + 1} / ${found.resultCount}`}
            </span>}
            {([
              ['Previous (Shift+Enter)', ArrowUp, () => runTerminalFind(-1)],
              ['Next (Enter)', ArrowDown, () => runTerminalFind(1)],
              ['Close (Esc)', X, closeTerminalFind],
            ] as const).map(([label, Icon, action]) => (
              <button key={label} type="button" onClick={action} title={label} aria-label={label}
                className="flex w-[26px] shrink-0 items-center justify-center text-ink-2 hover:bg-line hover:text-ink pointer-coarse:w-10">
                <Icon size={14} strokeWidth={1.5} aria-hidden="true" />
              </button>
            ))}
          </div>
        )}
        {session?.question && (
          <div role="group" aria-label={session.question.first ? 'Run this first' : 'Unlock editing'} className="flex shrink-0 flex-wrap items-center gap-2 border-b border-rule bg-chrome px-3 py-1">
            <span className="min-w-0 flex-1 truncate text-ink-2">{session.question.first?.reason ?? 'This command changes the file, which is open read-only.'}</span>
            <Button size="sm" onClick={() => { void session.agree(); terminalRef.current?.focus(); }}>{session.question.first ? `Run ${session.question.first.command} first` : 'Unlock and run'}</Button>
            <Button size="sm" variant="ghost" onClick={() => { session.decline(); terminalRef.current?.focus(); }}>{session.question.first ? 'Not now' : 'Keep read-only'}</Button>
          </div>
        )}
        {screen}
        <div role="group" aria-label="Terminal keys" className="relative z-10 hidden shrink-0 border-t border-rule bg-chrome pointer-coarse:flex">
          {TOUCH_KEYS.map(([name, data, Icon]) => (
            // taking the focus would close the on-screen keyboard.
            <button key={name} type="button" aria-label={name} onMouseDown={(event) => event.preventDefault()} onClick={() => session?.key(data)}
              className="flex h-11 min-w-0 flex-1 items-center justify-center border-r border-rule text-xs text-ink last:border-r-0 active:bg-line">
              {Icon ? <Icon size={16} strokeWidth={1.5} aria-hidden="true" /> : name}
            </button>
          ))}
        </div>
      </div>
    );
  }
);

RizinTerminal.displayName = 'RizinTerminal';
