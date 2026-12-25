import { Check } from '@/components/ui';

interface Props {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  // it is not copied before it is opened.
  large?: boolean;
}

export function PrivateChoice({ checked, onChange, disabled, large }: Props) {
  return (
    <Check label="Private workspace: keep nothing when the tab closes" checked={checked} disabled={disabled}
      hint={!checked ? 'Projects are saved in this browser.' : 'Files, commands and scripts stay in memory. Export to keep a copy.'
        + (large ? ' This file is read from the disk while it is open. Do not move or change it.' : '')}
      onChange={event => onChange(event.target.checked)} />
  );
}
