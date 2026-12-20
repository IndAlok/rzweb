import { useRef, type ReactNode } from 'react';
import { Button } from '@/components/ui';

interface Props {
  id?: string;
  label: string;
  title?: string;
  multiple?: boolean;
  folder?: boolean;
  disabled?: boolean;
  onFiles: (files: File[]) => void;
  children: ReactNode | ((ask: () => void) => ReactNode);
}

export function ChooseFiles({ id, label, title, multiple, folder, disabled, onFiles, children }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const ask = () => input.current?.click();
  return <>
    {typeof children === 'function' ? children(ask)
      : <Button id={id} size="sm" variant="ghost" title={title} disabled={disabled} onClick={ask}>{children}</Button>}
    <input ref={input} type="file" className="hidden" aria-label={label} multiple={multiple || folder} {...(folder && { webkitdirectory: '' })}
      onChange={event => {
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = '';
        if (files.length) onFiles(files);
      }} />
  </>;
}
