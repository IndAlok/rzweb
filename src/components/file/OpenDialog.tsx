import { useRef, useState } from 'react';
import { OpenOptions } from '@/components/file/OpenOptions';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui';
import type { RzwebContext } from '@/lib/rizin';
import type { Beginning } from '@/lib/rizin/startAgain';
import type { LoadedFile } from '@/stores/fileStore';

interface Props {
  file: File;
  privately?: boolean;
  source?: RzwebContext;
  beginning?: Beginning;
  onOpen: (file: LoadedFile) => void;
  onClose: () => void;
}

export function OpenDialog({ file, privately = false, source, beginning, onOpen, onClose }: Props) {
  const [temporary, setTemporary] = useState(privately);
  const openButton = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent focusFirst={openButton} className="max-h-[90dvh] max-w-2xl gap-0 overflow-auto">
        <DialogHeader>
          <DialogTitle className="mr-6 break-words leading-tight">Open {file.name}</DialogTitle>
          <DialogDescription>
            {beginning ? 'Opens the original file again as a new project. Notes, tags, attached files, bookmarks, comments, highlights, and function names and signatures that you set come along to the same place in the file. Byte edits and other changes stay in the project they are in.'
              : source ? 'Opens the original file again as a new project. Notes, tags and saved searches come along. To take comments, names, bookmarks and attached files too, open the project first and choose Open in another way in its Context history.'
              : 'Check how Rizin reads the file, or choose another way.'}
          </DialogDescription>
        </DialogHeader>
        <OpenOptions file={file} temporary={temporary} onTemporary={setTemporary} source={source} beginning={beginning} onOpen={onOpen} openButton={openButton} />
      </DialogContent>
    </Dialog>
  );
}
