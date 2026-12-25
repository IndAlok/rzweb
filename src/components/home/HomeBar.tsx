import { Search } from 'lucide-react';
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { MainMenu } from '@/components/shell/MainMenu';
import { Mark } from '@/components/shell/Mark';
import { MenuBar, type BarMenu } from '@/components/ui/Menu';
import { useMedia } from '@/hooks/useMedia';
import { SMALL } from '@/lib/screens';
import { useUIStore } from '@/stores/uiStore';

const square = 'grid h-12 w-11 shrink-0 place-items-center text-ink-2 active:bg-line aria-expanded:bg-line focus-visible:-outline-offset-2';

export function HomeBar({ menus, children }: { menus: BarMenu[]; children: ReactNode }) {
  const small = useMedia(SMALL);
  return (
    <header data-pane="" className="flex h-9 shrink-0 items-center border-b border-rule bg-chrome pr-2 pointer-coarse:h-12 max-sm:h-12 max-sm:pr-0">
      {small && <MainMenu menus={menus} className={square} />}
      <span role="img" aria-label="RzWeb" className="grid h-full w-11 shrink-0 place-items-center max-sm:w-8"><Mark /></span>
      {small ? <>
        <span aria-hidden="true" className="flex-1 pl-1 text-lg font-semibold">RzWeb</span>
        {/* ios brings its keyboard only for a field that gets the focus during the tap. */}
        <button type="button" className={square} aria-label="Search" onClick={() => flushSync(() => useUIStore.getState().openPalette())}><Search size={20} strokeWidth={1.5} aria-hidden="true" /></button>
      </> : <><MenuBar label="Main menu" menus={menus} /><span className="flex-1" /></>}
      {children}
    </header>
  );
}
