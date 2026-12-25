import { Check } from '@/components/ui';
import { useStorageRefused } from '@/hooks/useStorageRefused';

interface Props {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  // it is not copied before it is opened.
  large?: boolean;
}

export function PrivateChoice({ checked, onChange, disabled, large }: Props) {
  const refused = useStorageRefused();
  const inMemory = checked || refused;
  return (
    <Check label="Private workspace: keep nothing when the tab closes" checked={inMemory} disabled={disabled || refused}
      hint={(refused ? 'This browser saves nothing for this site. Files stay in memory until you close this page. Export what you want to keep.'
        : checked ? 'Files, commands and scripts stay in memory. Export to keep a copy.' : 'Projects are saved in this browser.')
        + (inMemory && large ? ' This file is read from the disk while it is open. Do not move or change it.' : '')}
      onChange={event => onChange(event.target.checked)} />
  );
}
