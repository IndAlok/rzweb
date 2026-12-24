import { useRef, useState } from 'react';
import { OpenOptions } from '@/components/file/OpenOptions';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui';
import type { RzwebContext } from '@/lib/rizin';
import type { LoadedFile } from '@/stores/fileStore';

interface Props {
  file: File;
  privately?: boolean;
  source?: RzwebContext;
  onOpen: (file: LoadedFile) => void;
  onClose: () => void;
}

export function OpenDialog({ file, privately = false, source, onOpen, onClose }: Props) {
  const [temporary, setTemporary] = useState(privately);
  const openButton = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent focusFirst={openButton} className="max-h-[90dvh] max-w-2xl gap-0 overflow-auto">
        <DialogHeader>
          <DialogTitle className="mr-6 break-words leading-tight">Open {file.name}</DialogTitle>
          <DialogDescription>
            {source ? 'Opens the original file again as a new project. Notes, tags and saved searches come along. Names, comments and bookmarks belong to the old addresses and stay in the project they are in.'
              : 'Check how Rizin reads the file, or choose another way.'}
          </DialogDescription>
        </DialogHeader>
        <OpenOptions file={file} temporary={temporary} onTemporary={setTemporary} source={source} onOpen={onOpen} openButton={openButton} />
      </DialogContent>
    </Dialog>
  );
}
