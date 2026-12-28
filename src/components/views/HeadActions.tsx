import { EllipsisVertical } from 'lucide-react';
import { MenuButton, type MenuEntry, type MenuItem } from '@/components/ui';
import { headSign, headWord } from './headLook';

interface Props {
  wide: boolean;
  actions: MenuItem[];
  first?: MenuEntry[];
}

export function HeadActions({ wide, actions, first = [] }: Props) {
  if (wide) return actions.map(({ label, hint, run }) => (
    <button key={label} type="button" title={hint && label + ' ' + hint} className={headWord} onClick={run}>{label}</button>
  ));
  return actions.length > 0 && (
    <MenuButton label="Listing" entries={() => [...first, ...actions]}>
      {props => <button type="button" {...props} aria-label="More for the listing" title="More" className={headSign}>
        <EllipsisVertical size={16} strokeWidth={1.5} aria-hidden="true" /><span className="sr-only">More for the listing</span></button>}
    </MenuButton>
  );
}
