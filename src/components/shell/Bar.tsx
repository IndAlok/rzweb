import { ArrowLeft, ArrowRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { MenuBar, type BarMenu } from '@/components/ui';
import { KEYS, keyText } from '@/lib/shortcuts';
import { MainMenu } from './MainMenu';
import { Mark } from './Mark';

interface BarProps {
  menus: BarMenu[];
  // puts the menus behind one button.
  narrow: boolean;
  home: () => void;
  steps: { back: boolean; forward: boolean };
  step: (by: -1 | 1) => void;
  // the file tabs and the search field.
  tabs: ReactNode;
  search: ReactNode;
}

const arrow = 'grid h-control w-6 shrink-0 place-items-center rounded text-ink-2 enabled:hover:bg-line enabled:hover:text-ink disabled:opacity-40';

export function Bar({ menus, narrow, home, steps, step, tabs, search }: BarProps) {
  return (
    <header data-pane="" className="flex h-9 shrink-0 items-center border-b border-rule bg-chrome pr-2 pointer-coarse:h-12">
      <button type="button" title="Back to Home" onClick={home} className="grid h-full w-11 shrink-0 place-items-center text-ink hover:bg-line focus-visible:-outline-offset-2"><Mark /></button>
      {narrow
        ? <MainMenu menus={menus} className="mr-2 grid h-full w-11 shrink-0 place-items-center text-ink-2 hover:bg-line hover:text-ink aria-expanded:bg-line focus-visible:-outline-offset-2" />
        : <MenuBar label="Main menu" menus={menus} />}
      <div className="flex h-full min-w-0 flex-1 items-end">{tabs}</div>
      <div className="ml-3 flex shrink-0 items-center gap-1">
        <button type="button" className={arrow} title={`Previous address (${keyText(KEYS.back)})`} aria-label="Previous address" disabled={!steps.back} onClick={() => step(-1)}><ArrowLeft size={15} strokeWidth={1.5} aria-hidden="true" /></button>
        <button type="button" className={arrow} title={`Next address (${keyText(KEYS.forward)})`} aria-label="Next address" disabled={!steps.forward} onClick={() => step(1)}><ArrowRight size={15} strokeWidth={1.5} aria-hidden="true" /></button>
        <div className="ml-1">{search}</div>
      </div>
    </header>
  );
}
