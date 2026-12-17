import { Menu } from 'lucide-react';
import { MenuButton, type BarMenu } from '@/components/ui';

export function MainMenu({ menus, className }: { menus: BarMenu[]; className?: string }) {
  return (
    <MenuButton label="Main menu" entries={() => menus.map(({ label, entries }) => ({ label, items: entries }))}>
      {props => <button type="button" {...props} aria-label="Main menu" title="Main menu" className={className}><Menu size={20} strokeWidth={1.5} aria-hidden="true" /><span className="sr-only">Main menu</span></button>}
    </MenuButton>
  );
}
