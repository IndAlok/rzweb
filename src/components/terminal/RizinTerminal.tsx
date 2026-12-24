import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Terminal, type ITheme } from '@xterm/xterm';
import { downloadBytes } from '@/lib/utils/download';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import '@xterm/xterm/css/xterm.css';

import { useSettingsStore, useSessionStore, useTabStore } from '@/stores';
import { createTemporarySession, projectSession } from '@/stores/sessionStore';
import { composes, copiesOrPastes } from '@/lib/shortcuts';
import { cn, cssVarHex, plainText } from '@/lib/utils';
import { tabState } from '@/lib/utils/tabState';
import { useTheme } from '@/providers';
import { useReducedMotion } from '@/hooks';
import { Search, ArrowUp, ArrowDown, ArrowLeft, ArrowRight, X } from 'lucide-react';
import type { RizinInstance } from '@/lib/rizin';
import { PasteDialog } from './PasteDialog';
import { pastedCommands } from './pastedCommands';
import { TerminalSession } from './session';

// Builds an xterm theme from the active CSS theme variables so the terminal
// tracks whatever theme is selected.
function readTerminalTheme(): ITheme {
  const c = cssVarHex;
  return {
    background: c('--background'),
    foreground: c('--foreground'),
    cursor: c('--primary'),
    cursorAccent: c('--background'),
    selectionBackground: c('--accent'),
    black: c('--muted'),
    red: c('--destructive'),
    green: c('--success'),
    yellow: c('--warning'),
    blue: c('--primary'),
    magenta: c('--code-keyword'),
    cyan: c('--code-instruction'),
    white: c('--foreground'),
    brightBlack: c('--muted-foreground'),
    brightRed: c('--destructive'),
    brightGreen: c('--code-string'),
    brightYellow: c('--code-number'),
    brightBlue: c('--code-function'),
    brightMagenta: c('--code-register'),
    brightCyan: c('--code-instruction'),
    brightWhite: c('--foreground'),
  };
}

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
  // text for the line, without running it.
  draft?: string;
  onDraftConsumed?: () => void;
  // asks whether to restart the engine, for a command that nothing else ends.
  onRestart?: () => void;
  onOpenScript?: (text: string) => void;
}

// what an on-screen keyboard does not have.
const TOUCH_KEYS = [
  ['Tab', '\t', null], ['Up', '\x1b[A', ArrowUp], ['Down', '\x1b[B', ArrowDown], ['Left', '\x1b[D', ArrowLeft], ['Right', '\x1b[C', ArrowRight],
  ['Ctrl-C', '\x03', null],
] as const;

const tabOf = tabState(() => ({ session: new TerminalSession(), history: createTemporarySession() }));

const HEADER = [
  '\x1b[1;36m============================================================\x1b[0m',
  '\x1b[1;36m|\x1b[0m          \x1b[1;37mRzWeb - Rizin Web Interface\x1b[0m                      \x1b[1;36m|\x1b[0m',
  '\x1b[1;36m|\x1b[0m          Browser-based reverse engineering                \x1b[1;36m|\x1b[0m',
  '\x1b[1;36m============================================================\x1b[0m',
  '',
  '\x1b[33mWaiting for Rizin...\x1b[0m',
];

function greeting(rizin: RizinInstance) {
  const { analysis, currentFile } = rizin;
  return [
    ...HEADER,
    '\x1b[32mConnected to Rizin!\x1b[0m',
    `\x1b[90mFile: ${plainText(currentFile?.name || 'unknown')}\x1b[0m`,
    ...(analysis ? [`\x1b[90mFunctions: ${analysis.functions.length}, Strings: ${analysis.strings.length}\x1b[0m`] : []),
    '\x1b[90mType commands. Try: "afl", "iz", "pdf @ main", "?"\x1b[0m',
    '\x1b[90mFind commands by what they do: "?*~rename"\x1b[0m',
    '',
  ];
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

export const RizinTerminal = forwardRef<RizinTerminalRef, RizinTerminalProps>(
  ({ rizin, className, onReady, pendingCommand, onPendingCommandConsumed, draft, onDraftConsumed, onRestart, onOpenScript }, ref) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const terminalRef = useRef<Terminal | null>(null);
    const fitAddonRef = useRef<FitAddon | null>(null);
    const searchAddonRef = useRef<SearchAddon | null>(null);
    const [, changed] = useReducer((count: number) => count + 1, 0);
    const tab = useMemo(() => rizin && tabOf(rizin), [rizin]);
    const session = tab?.session;

    const { terminalFontSize, terminalScrollback, terminalCursorBlink, terminalScreenReader, terminalHistory } = useSettingsStore();
    const reducedMotion = useReducedMotion();
    const options = useMemo(() => ({
      cursorBlink: terminalCursorBlink && !reducedMotion,
      scrollback: terminalScrollback,
      fontSize: terminalFontSize,
      screenReaderMode: terminalScreenReader,
    }), [terminalCursorBlink, reducedMotion, terminalScrollback, terminalFontSize, terminalScreenReader]);
    const { resolvedThemeId } = useTheme();

    const project = useTabStore((state) => state.tabs.find(({ file }) => file.tab === rizin?.currentFile?.tab)?.file);
    const history = useMemo(() => {
      if (!project || project.temporary) return tab?.history;
      return terminalHistory === 'shared' ? useSessionStore : projectSession(project.id);
    }, [tab, terminalHistory, project]);

    // the open terminal reads these when it needs them, so a new value does not reconnect it.
    const latest = useRef({ options, history, onRestart });
    useLayoutEffect(() => {
      latest.current = { options, history, onRestart };
    });
    // the engine turns to a waiting command without a word to the session.
    useLayoutEffect(() => rizin?.onStateChanged(changed), [rizin]);

    const [searchOpen, setSearchOpen] = useState(false);
    const [searchValue, setSearchValue] = useState('');
    const [terminalReady, setTerminalReady] = useState(false);
    const [pasted, setPasted] = useState<{ text: string; commands: string[] } | null>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);

    const runTerminalFind = useCallback((direction: 1 | -1) => {
      const addon = searchAddonRef.current;
      if (!addon || !searchValue) return;
      if (direction === 1) addon.findNext(searchValue, { caseSensitive: false });
      else addon.findPrevious(searchValue, { caseSensitive: false });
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

    useLayoutEffect(() => {
      let disposed = false;
      let setupFrame = 0;
      let fitFrame = 0;
      let term: Terminal | null = null;
      let webglAddon: WebglAddon | null = null;
      let resizeObserver: ResizeObserver | null = null;
      // the prompt names the address, which the page moves too.
      const unfollow = rizin?.onStateChanged(() => session?.draw());

      const setup = () => {
        if (disposed) return;
        const container = containerRef.current;
        if (!container) return;

        // Opening xterm into a 0x0 container makes its renderer compute
        // undefined dimensions, wait for a layout before opening.
        if (container.clientWidth === 0 || container.clientHeight === 0) {
          setupFrame = requestAnimationFrame(setup);
          return;
        }

        const opened = new Terminal({
          ...latest.current.options,
          convertEol: true,
          fontFamily: 'JetBrains Mono, Fira Code, Consolas, monospace',
          theme: readTerminalTheme(),
          // the engine picks its own colors, which can be too faint for the theme.
          minimumContrastRatio: 4.5,
          allowProposedApi: true,
        });
        term = opened;

        const fitAddon = new FitAddon();
        const searchAddon = new SearchAddon();
        opened.loadAddon(fitAddon);
        opened.loadAddon(searchAddon);
        opened.loadAddon(new WebLinksAddon());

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
          if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key === 'f' || event.key === 'F')) {
            event.preventDefault();
            setSearchOpen(true);
            return false;
          }
          if (copiesOrPastes(event, opened.hasSelection())) return false;
          const leaves = event.key === 'Tab' && (leaving || event.shiftKey);
          leaving = event.key === 'Escape' && !session?.completion;
          return !leaves;
        });

        if (!drawsInSoftware()) try {
          webglAddon = new WebglAddon();
          webglAddon.onContextLoss(() => {
            try { webglAddon?.dispose(); } catch { /* already torn down */ }
            webglAddon = null;
          });
          opened.loadAddon(webglAddon);
        } catch {
          // Ignore WebGL acceleration issues and keep the software renderer.
          webglAddon = null;
        }

        fitAddon.fit();

        terminalRef.current = opened;
        fitAddonRef.current = fitAddon;
        searchAddonRef.current = searchAddon;

        if (rizin && session) {
          const first = session.attach({
            term: opened,
            engine: rizin,
            history: () => latest.current.history?.getState().commandHistory ?? [],
            remember: (command) => latest.current.history?.getState().addToHistory(command),
            completion: () => {
              const { terminalAutocompleteMinChars, terminalAutocompleteMaxResults } = useSettingsStore.getState();
              return { minChars: terminalAutocompleteMinChars, maxResults: terminalAutocompleteMaxResults };
            },
            restart: () => latest.current.onRestart?.(),
            changed,
          });
          if (first) session.print(greeting(rizin));
          opened.onData((data) => session.key(data));
          opened.onResize(() => session.draw());
        } else {
          HEADER.forEach((line) => opened.writeln(line));
        }

        onReady?.();

        const refit = () => {
          cancelAnimationFrame(fitFrame);
          fitFrame = requestAnimationFrame(() => {
            if (disposed || !container.isConnected) return;
            try {
              fitAddon.fit();
            } catch {
              // Transient layout, ignore.
            }
          });
        };
        resizeObserver = new ResizeObserver(refit);
        resizeObserver.observe(container);
        setTerminalReady(true);
      };

      setupFrame = requestAnimationFrame(setup);

      return () => {
        disposed = true;
        unfollow?.();
        cancelAnimationFrame(setupFrame);
        cancelAnimationFrame(fitFrame);
        resizeObserver?.disconnect();
        // xterm 5.5 queues an uncancellable Viewport.syncScrollArea timer
        // during open. Let it finish before releasing its renderer.
        const previous = term;
        if (previous) {
          session?.detach();
          previous.element?.remove();
          setTimeout(() => {
            try { previous.dispose(); } catch { /* GPU context already lost. */ }
          }, 0);
        }
        terminalRef.current = null;
        fitAddonRef.current = null;
        searchAddonRef.current = null;
        setTerminalReady(false);
      };
    }, [rizin, session, onReady]);

    // Repaint the terminal when the active theme changes.
    useEffect(() => {
      const term = terminalRef.current;
      if (!term || !terminalReady) return;
      term.options.theme = readTerminalTheme();
    }, [resolvedThemeId, terminalReady]);

    useEffect(() => {
      const term = terminalRef.current;
      if (!term || !terminalReady) return;
      Object.assign(term.options, options);
      fitAddonRef.current?.fit();
    }, [options, terminalReady]);

    // run a cmd pushed from the cmd palette as if typed at the prompt.
    useEffect(() => {
      if (!terminalReady || !session || !pendingCommand) return;
      session.submit(pendingCommand);
      onPendingCommandConsumed?.();
    }, [terminalReady, session, pendingCommand, onPendingCommandConsumed]);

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
            // Ignore fit errors while panels are settling.
          }
        }, 0);
      }
    }, [className]);

    const completion = session?.completion;
    const catalog = completion ? rizin?.getCommandCatalog() : undefined;

    const screen = (
      <div className="relative min-h-0 flex-1">
        <div ref={containerRef} className="h-full w-full" onPasteCapture={event => {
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
        <div className="absolute bottom-1 right-3 z-10 flex gap-2 rounded bg-background/90 px-2 text-xs">
          {session?.busy ? <span>{session.activity}</span> : session?.elapsed != null && <span>{session.elapsed} ms</span>}
          <button onClick={() => {
            const term = terminalRef.current;
            if (term) downloadBytes(new TextEncoder().encode(transcript(term)), 'terminal.txt');
          }}>Save transcript</button>
        </div>
        {searchOpen && (
          <div role="search" className="absolute right-3 top-3 z-20 flex items-center gap-1 rounded-md border border-border bg-popover/95 px-2 py-1 shadow-xl backdrop-blur">
            <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <input
              ref={searchInputRef}
              value={searchValue}
              onChange={(event) => {
                const value = event.target.value;
                setSearchValue(value);
                if (value) searchAddonRef.current?.findNext(value, { caseSensitive: false, incremental: true });
                else searchAddonRef.current?.clearDecorations();
              }}
              onKeyDown={(event) => {
                if (composes(event.nativeEvent)) return;
                if (event.key === 'Enter') {
                  event.preventDefault();
                  runTerminalFind(event.shiftKey ? -1 : 1);
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  closeTerminalFind();
                }
              }}
              aria-label="Find in terminal"
              placeholder="Find in terminal…"
              className="w-44 bg-transparent text-xs text-popover-foreground outline-none placeholder:text-muted-foreground"
            />
            {([
              ['Previous (Shift+Enter)', ArrowUp, () => runTerminalFind(-1)],
              ['Next (Enter)', ArrowDown, () => runTerminalFind(1)],
              ['Close (Esc)', X, closeTerminalFind],
            ] as const).map(([label, Icon, action]) => (
              <button key={label} onClick={action} title={label} aria-label={label}
                className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-accent-foreground">
                <Icon className="h-3.5 w-3.5" />
              </button>
            ))}
          </div>
        )}
        {session && completion && (
          <div className="absolute bottom-3 left-3 z-10 max-w-[min(40rem,calc(100%-1.5rem))] overflow-hidden rounded-md border border-primary/30 bg-popover/95 text-popover-foreground shadow-2xl backdrop-blur-sm">
            <div className="flex items-center justify-between gap-4 border-b border-border px-3 py-2 text-[10px] font-mono uppercase tracking-wide text-muted-foreground">
              <span>Autocomplete</span>
              <span>{completion.options.length} matches</span>
            </div>
            <div role="listbox" aria-label="Completions" className="max-h-72 overflow-auto">
              {completion.options.map((option, index) => {
                const isSelected = index === completion.selected;
                const help = catalog?.[option];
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
                    className={cn(
                      'cursor-pointer border-b border-border/60 px-3 py-2 font-mono last:border-b-0',
                      isSelected && 'bg-accent text-accent-foreground'
                    )}
                  >
                    <div className="flex items-center justify-between gap-4">
                      <span className="truncate text-sm">{option}</span>
                      {help?.args && <span className="truncate text-[10px] text-muted-foreground">{help.args}</span>}
                    </div>
                    {(help?.summary || help?.description) && (
                      <div className="mt-1 truncate text-[10px] text-muted-foreground">
                        {help.summary || help.description}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="border-t border-border px-3 py-2 text-[10px] font-mono text-muted-foreground">
              Tab completes. Arrow keys browse. Enter accepts only after selection. The list shows up to your configured max.
            </div>
          </div>
        )}
      </div>
    );

    return (
      <div className={cn('terminal-container flex flex-col', className)}>
        {screen}
        <div role="group" aria-label="Terminal keys" className="hidden shrink-0 gap-1 border-t border-border bg-card p-1 [@media(hover:none)]:flex">
          {TOUCH_KEYS.map(([name, data, Icon]) => (
            // taking the focus would close the on-screen keyboard.
            <button key={name} type="button" aria-label={name} onMouseDown={(event) => event.preventDefault()} onClick={() => session?.key(data)}
              className="flex h-9 min-w-0 flex-1 items-center justify-center rounded border border-border text-xs">
              {Icon ? <Icon className="h-4 w-4" /> : name}
            </button>
          ))}
        </div>
      </div>
    );
  }
);

RizinTerminal.displayName = 'RizinTerminal';
