import { useRef, type ReactNode } from 'react';
import { Button } from '@/components/ui';

interface Props {
  label: string;
  title?: string;
  multiple?: boolean;
  folder?: boolean;
  disabled?: boolean;
  onFiles: (files: File[]) => void;
  children: ReactNode;
}

export function ChooseFiles({ label, title, multiple, folder, disabled, onFiles, children }: Props) {
  const input = useRef<HTMLInputElement>(null);
  return <>
    <Button size="sm" variant="outline" title={title} disabled={disabled} onClick={() => input.current?.click()}>{children}</Button>
    <input ref={input} type="file" className="hidden" aria-label={label} multiple={multiple || folder} {...(folder && { webkitdirectory: '' })}
      onChange={event => {
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = '';
        if (files.length) onFiles(files);
      }} />
  </>;
}
