import { Menu } from 'lucide-react';
import { MenuButton, type BarMenu } from '@/components/ui';

// every menu behind one button, where the bar has no room for them.
export function MainMenu({ menus, className }: { menus: BarMenu[]; className?: string }) {
  return (
    <MenuButton label="Main menu" entries={() => menus.map(({ label, entries }) => ({ label, items: entries }))}>
      {props => <button type="button" {...props} aria-label="Main menu" title="Main menu" className={className}><Menu size={20} strokeWidth={1.5} aria-hidden="true" /></button>}
    </MenuButton>
  );
}
