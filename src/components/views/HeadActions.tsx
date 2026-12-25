import { EllipsisVertical } from 'lucide-react';
import { MenuButton, type MenuEntry, type MenuItem } from '@/components/ui';
import { headSign, headWord } from './headLook';

interface Props {
  // a narrow pane has them in a menu.
  wide: boolean;
  actions: MenuItem[];
  // only in the menu, because a wider head has a control for it.
  first?: MenuEntry[];
}

// what the head of a listing offers, in words.
export function HeadActions({ wide, actions, first = [] }: Props) {
  if (wide) return actions.map(({ label, hint, run }) => (
    <button key={label} type="button" title={hint && label + ' ' + hint} className={headWord} onClick={run}>{label}</button>
  ));
  return actions.length > 0 && (
    <MenuButton label="Listing" entries={() => [...first, ...actions]}>
      {props => <button type="button" {...props} aria-label="More for the listing" title="More" className={headSign}>
        <EllipsisVertical size={16} strokeWidth={1.5} aria-hidden="true" /></button>}
    </MenuButton>
  );
}
