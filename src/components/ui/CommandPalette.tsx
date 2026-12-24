import { useMemo, useState, useEffect } from 'react';
import { Command } from 'cmdk';
import { Search, Quote, Keyboard, Settings, Package, ArrowUpRight, Layers, FunctionSquare, Hash, ChevronRight, Flag, PanelsTopLeft, Star, Terminal } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import { useEngineData, type Bookmark } from '@/hooks';
import { resetLayout, useUIStore, type ActivePanel } from '@/stores';
import type { RizinInstance } from '@/lib/rizin';
import type { Address } from '@/lib/rizin/analysisModel';
import type { Located } from '@/lib/rizin/navigation';
import { ALT_KEY, MOD_KEY } from '@/lib/shortcuts';
import type { View } from '@/lib/views';
import { formatAddressShort } from '@/lib/utils/format';
import type { RzExport, RzFunction, RzImport, RzSection, RzString } from '@/types/rizin';
import { findCommands, type CommandHelp } from '../../../mcp/src/commandHelp';
import { find, isPlace, matches, MAX_RESULTS, searchable } from './paletteSearch';
import { Dialog, DialogContent } from './Dialog';

interface CommandPaletteProps {
  rizin: RizinInstance | null;
  revision: number;
  views: readonly View[];
  functions: RzFunction[];
  strings: RzString[];
  imports: RzImport[];
  exports: RzExport[];
  sections: RzSection[];
  marks: Bookmark[];
  locate: (text: string) => Promise<Located>;
  open: (place: Located) => void;
  onString: (address: Address) => void;
  onSelectFunction: (fn: RzFunction) => void;
  onSelectView: (view: ActivePanel) => void;
  onRunCommand: (command: string) => void;
  // rizin's help, and where a command from it is typed without running it.
  commands?: Record<string, CommandHelp>;
  onTypeCommand: (text: string) => void;
}

interface Named {
  name: string;
  address: Address;
}
type Group = [title: string, icon: LucideIcon, rows: Named[]];

const groupClass = 'px-2 py-1.5 text-[10px] font-medium text-muted-foreground uppercase tracking-wider';
// of each kind besides functions and strings.
const MOST_PLACES = 20;

export function CommandPalette({
  rizin, revision, views, functions, strings, imports, exports, sections, marks,
  locate, open, onString, onSelectFunction, onSelectView, onRunCommand, commands, onTypeCommand,
}: CommandPaletteProps) {
  const { commandPaletteOpen, setCommandPaletteOpen, setSettingsDialogOpen, setShortcutsDialogOpen } = useUIStore();
  const [query, setQuery] = useState('');
  const [marked, setMarked] = useState('');
  const [looking, setLooking] = useState(false);

  useEffect(() => {
    if (!commandPaletteOpen) setQuery('');
  }, [commandPaletteOpen]);

  const trimmed = query.trim();
  const isCommand = trimmed.startsWith('>');
  const commandText = isCommand ? trimmed.slice(1).trim() : '';
  const helpFor = commands && trimmed.startsWith('?') ? trimmed.slice(1).trim() : null;
  const isPlain = !isCommand && helpFor === null;

  const searching = commandPaletteOpen && isPlain && trimmed !== '';
  // one or two letters match nearly every string.
  const searchStrings = searching && trimmed.length > 2;
  const functionNames = useMemo(() => searching ? searchable(functions, (fn) => fn.name, (fn) => fn.offset) : [],
    [searching, functions]);
  const stringTexts = useMemo(() => searchStrings ? searchable(strings, (str) => str.string, (str) => str.vaddr) : [],
    [searchStrings, strings]);
  const { items: fnMatches, named } = useMemo(() => find(functionNames, trimmed), [functionNames, trimmed]);
  const { items: strMatches } = useMemo(() => find(stringTexts, trimmed), [stringTexts, trimmed]);

  const helpMatches = useMemo(() => commands && helpFor ? findCommands(commands, helpFor) : [], [commands, helpFor]);
  const described = helpMatches.find(({ name }) => marked === 'help-' + name);

  const { value: flags } = useEngineData(rizin, 'flags', revision, async (rz) =>
    (await rz.flags('*')).flags.map(({ name, offset }) => ({ name, address: offset ?? '' })), searching);
  const placeNames = useMemo(() => {
    if (!searching) return [];
    const kinds: Group[] = [
      ['Bookmarks', Star, marks],
      ['Imports', Package, imports.map(({ name, plt }) => ({ name, address: plt ?? '' }))],
      ['Exports', ArrowUpRight, exports.map(({ name, vaddr }) => ({ name, address: vaddr ?? '' }))],
      ['Sections', Layers, sections.map(({ name, vaddr }) => ({ name, address: vaddr }))],
      ['Flags', Flag, flags ?? []],
    ];
    return kinds.map(([title, icon, rows]) => ({ title, icon, rows: searchable(rows, (row) => row.name, (row) => row.address) }));
  }, [searching, marks, imports, exports, sections, flags]);
  const places = useMemo(() => {
    // a flag that rizin made for one of the others is the same place once more.
    const above = new Map<string, string[]>();
    const add = (address: unknown, name: string) => {
      const key = formatAddressShort(address as Address);
      above.set(key, [...(above.get(key) ?? []), name]);
    };
    fnMatches.forEach((fn) => add(fn.offset, fn.name));
    strMatches.forEach((str) => add(str.vaddr, ''));
    return placeNames.map(({ title, icon, rows }) => {
      let items = find(rows, trimmed).items;
      if (title === 'Flags') items = items.filter(({ address, name }) => !above.get(formatAddressShort(address))?.some((other) => name.includes(other)));
      items = items.slice(0, MOST_PLACES);
      items.forEach(({ address, name }) => add(address, name));
      return { title, icon, items };
    });
  }, [placeNames, fnMatches, strMatches, trimmed]);

  if (!commandPaletteOpen) return null;

  const close = () => setCommandPaletteOpen(false);
  const choose = (act: () => void) => () => {
    act();
    close();
  };
  // stays open with the reason when nothing is there.
  const goTo = async () => {
    setLooking(true);
    try {
      const place = await locate(trimmed);
      if (!useUIStore.getState().commandPaletteOpen) return;
      close();
      open(place);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setLooking(false);
    }
  };

  const typeCommand = ({ name, args }: CommandHelp) => {
    onTypeCommand(args ? name + ' ' : name);
    close();
  };

  const wanted = trimmed.toLowerCase();
  const navMatches = !isPlain ? [] : views.filter(({ title, alias }) => matches(trimmed, title) || (alias && matches(trimmed, alias)));
  const viewOnTop = !named && navMatches.some(({ title }) => title.toLowerCase() === wanted);
  const placeOnTop = searching && !named && isPlace(trimmed);
  const showSettings = isPlain && matches(trimmed, 'open settings');
  const showShortcuts = isPlain && matches(trimmed, 'keyboard shortcuts');
  const showReset = isPlain && matches(trimmed, 'reset layout');
  const hasAny = commandText !== '' || helpMatches.length > 0 || fnMatches.length > 0 || strMatches.length > 0 || places.some(({ items }) => items.length > 0)
    || navMatches.length > 0 || placeOnTop || showSettings || showShortcuts || showReset;

  const placeEntry = searching && (
    <Command.Group heading="Go to" className={groupClass}>
      <CommandItem value="place" onSelect={() => void goTo()}>
        <Hash className="mr-2 h-4 w-4 shrink-0" />
        <span className="truncate font-mono" aria-busy={looking}>{trimmed}</span>
      </CommandItem>
    </Command.Group>
  );
  const viewEntries = navMatches.length > 0 && (
    <Command.Group heading="Navigation" className={groupClass}>
      {navMatches.map(({ id, title, icon: Icon, digit }) => (
        <CommandItem key={id} value={`nav-${id}`} onSelect={choose(() => onSelectView(id))}>
          <Icon className="mr-2 h-4 w-4" />
          <span>{title}</span>
          {digit && <CommandShortcut>{ALT_KEY}{digit}</CommandShortcut>}
        </CommandItem>
      ))}
    </Command.Group>
  );

  return (
    <Dialog open onOpenChange={setCommandPaletteOpen}>
      <DialogContent
        aria-label="Command palette"
        overlayClassName="bg-black/60 backdrop-blur-sm"
        className="top-[10vh] block max-w-[640px] translate-y-0 overflow-hidden rounded-xl bg-card p-0 shadow-2xl sm:rounded-xl [&>button]:hidden"
      >
        <Command shouldFilter={false} label="Command palette" value={marked} onValueChange={setMarked} className="flex h-full w-full flex-col">
          <div className="flex items-center border-b border-border px-3" cmdk-input-wrapper="">
            <Search className="mr-2 h-4 w-4 shrink-0 opacity-50" />
            <Command.Input
              value={query}
              onValueChange={setQuery}
              placeholder="Find a name, go to 0x... or main+4, > run or ? find a command"
              className="flex h-12 w-full rounded-md bg-transparent py-3 text-sm outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50"
            />
          </div>
          <Command.List className="max-h-[min(320px,60dvh)] overflow-y-auto overflow-x-hidden p-2 scrollbar-thin">
            {!hasAny && (
              <div className="py-6 text-center text-sm text-muted-foreground">
                {helpFor === '' ? 'Type what the command does, such as rename or references.' : 'No results found.'}
                {searching && !searchStrings && ' Strings are searched from three characters on.'}
              </div>
            )}

            {commandText && (
              <Command.Group heading="Rizin" className={groupClass}>
                <CommandItem value="run-command" onSelect={choose(() => onRunCommand(commandText))}>
                  <ChevronRight className="mr-2 h-4 w-4 text-primary" />
                  <span className="font-mono">{commandText}</span>
                  <CommandShortcut>Run</CommandShortcut>
                </CommandItem>
              </Command.Group>
            )}

            {helpMatches.length > 0 && (
              <Command.Group heading="Rizin help" className={groupClass}>
                {helpMatches.slice(0, MAX_RESULTS).map(help => (
                  <CommandItem key={help.name} value={'help-' + help.name} onSelect={() => typeCommand(help)}>
                    <Terminal className="mr-2 h-4 w-4 shrink-0" />
                    <span className="min-w-0 normal-case tracking-normal">
                      <span className="block truncate font-mono">{help.name}{help.args}</span>
                      <span className="block truncate text-xs text-muted-foreground">{help.summary}</span>
                    </span>
                  </CommandItem>
                ))}
                {helpMatches.length > MAX_RESULTS && <p className="px-2 py-1.5 text-xs normal-case tracking-normal">
                  {helpMatches.length - MAX_RESULTS} more. Add a word to narrow them down.
                </p>}
              </Command.Group>
            )}

            {placeOnTop && placeEntry}
            {viewOnTop && viewEntries}

            {fnMatches.length > 0 && (
              <Command.Group heading="Functions" className={groupClass}>
                {fnMatches.map((fn) => (
                  <CommandItem key={`fn-${fn.offset}-${fn.name}`} value={`fn-${fn.offset}-${fn.name}`} onSelect={choose(() => onSelectFunction(fn))}>
                    <FunctionSquare className="mr-2 h-4 w-4 shrink-0" />
                    <span className="truncate">{fn.name}</span>
                    <CommandShortcut className="font-mono">{formatAddressShort(fn.offset)}</CommandShortcut>
                  </CommandItem>
                ))}
              </Command.Group>
            )}

            {places.map(({ title, icon: Icon, items }) => items.length > 0 && (
              <Command.Group key={title} heading={title} className={groupClass}>
                {items.map(({ name, address }, index) => (
                  <CommandItem key={index} value={`${title}-${index}`} onSelect={choose(() => open({ address }))}>
                    <Icon className="mr-2 h-4 w-4 shrink-0" />
                    <span className="truncate">{name}</span>
                    <CommandShortcut className="font-mono">{formatAddressShort(address)}</CommandShortcut>
                  </CommandItem>
                ))}
              </Command.Group>
            ))}

            {strMatches.length > 0 && (
              <Command.Group heading="Strings" className={groupClass}>
                {strMatches.map((str, index) => (
                  <CommandItem key={`str-${str.vaddr}-${index}`} value={`str-${str.vaddr}-${index}`} onSelect={choose(() => onString(str.vaddr!))}>
                    <Quote className="mr-2 h-4 w-4 shrink-0" />
                    <span className="truncate">{str.string}</span>
                    <CommandShortcut className="font-mono">{formatAddressShort(str.vaddr)}</CommandShortcut>
                  </CommandItem>
                ))}
              </Command.Group>
            )}

            {!viewOnTop && viewEntries}

            {(showSettings || showShortcuts || showReset) && (
              <Command.Group heading="Settings & Info" className={groupClass}>
                {showSettings && (
                  <CommandItem value="settings" onSelect={choose(() => setSettingsDialogOpen(true))}>
                    <Settings className="mr-2 h-4 w-4" />
                    <span>Open Settings</span>
                    <CommandShortcut>{MOD_KEY},</CommandShortcut>
                  </CommandItem>
                )}
                {showShortcuts && (
                  <CommandItem value="shortcuts" onSelect={choose(() => setShortcutsDialogOpen(true))}>
                    <Keyboard className="mr-2 h-4 w-4" />
                    <span>Keyboard Shortcuts</span>
                    <CommandShortcut>{MOD_KEY}/</CommandShortcut>
                  </CommandItem>
                )}
                {showReset && (
                  <CommandItem value="reset-layout" onSelect={choose(resetLayout)}>
                    <PanelsTopLeft className="mr-2 h-4 w-4" />
                    <span>Reset Layout</span>
                  </CommandItem>
                )}
              </Command.Group>
            )}

            {!placeOnTop && placeEntry}
          </Command.List>
          {described && (described.description || described.details) && (
            <div role="region" aria-label={'Help for ' + described.name} tabIndex={0}
              className="max-h-40 space-y-2 overflow-y-auto border-t border-border px-3 py-2 text-xs text-muted-foreground">
              {described.description && <p className="whitespace-pre-wrap">{described.description}</p>}
              {described.details?.map(({ title, lines }, i) => (
                <div key={i}>
                  <p className="font-medium">{title}</p>
                  {lines.map(({ text, comment }, j) => <p key={j}><span className="font-mono text-foreground">{text}</span> {comment}</p>)}
                </div>
              ))}
            </div>
          )}
          <div className="border-t border-border px-3 py-2 text-[10px] text-muted-foreground flex items-center gap-3">
            <span><span className="font-mono text-foreground">0x...</span> <span className="font-mono text-foreground">name+4</span> <span className="font-mono text-foreground">file:0x...</span> go to</span>
            <span><span className="font-mono text-foreground">&gt;</span> run command</span>
            {commands && <span><span className="font-mono text-foreground">?</span> find command</span>}
            <span><span className="font-mono text-foreground">Enter</span> select</span>
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  );
}

function CommandItem({ children, value, onSelect }: { children: React.ReactNode; value: string; onSelect?: () => void }) {
  return (
    <Command.Item
      value={value}
      onSelect={onSelect}
      className="relative flex cursor-default select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none aria-selected:bg-accent aria-selected:text-accent-foreground"
    >
      {children}
    </Command.Item>
  );
}

function CommandShortcut({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={`ml-auto pl-3 text-xs tracking-widest text-muted-foreground ${className ?? ''}`}>
      {children}
    </span>
  );
}
