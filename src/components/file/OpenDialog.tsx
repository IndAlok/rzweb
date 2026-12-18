import { useRef, useState } from 'react';
import { OpenOptions } from '@/components/file/OpenOptions';
import { Button, Dialog, DialogPanel } from '@/components/ui';
import { VisibleText } from '@/components/ui/VisibleText';
import type { RzwebContext } from '@/lib/rizin';
import type { Beginning } from '@/lib/rizin/startAgain';
import type { LoadedFile } from '@/stores/fileStore';

interface Props {
  file: File;
  privately?: boolean;
  source?: RzwebContext;
  beginning?: Beginning;
  onOpen: (file: LoadedFile) => void;
  onLeft?: () => void;
  close: () => void;
}

export function OpenDialog({ file, privately = false, source, beginning, onOpen, onLeft, close }: Props) {
  const [temporary, setTemporary] = useState(privately);
  const openButton = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open onOpenChange={close}>
      <OpenOptions file={file} temporary={temporary} onTemporary={setTemporary} source={source} beginning={beginning} onOpen={onOpen} onLeft={onLeft} openButton={openButton}
        frame={(options, actions, listed) => (
          <DialogPanel title={<>Open <span translate="no"><VisibleText text={file.name} /></span></>} focusFirst={openButton} actions={actions}
            text={beginning ? 'Opens the original file again as a new project. Notes, tags, attached files, bookmarks, comments, highlights, and function names and signatures that you set come along to the same place in the file. Byte edits and other changes stay in the project they are in.'
              : source ? 'Opens the original file again as a new project. Notes, tags and saved searches come along. To take comments, names, bookmarks and attached files too, open the project first and choose Open in another way in its Project history.'
              : listed ? 'Choose a file inside it, or open it as a whole.' : 'Check how Rizin reads the file, or choose another way.'}>{options}</DialogPanel>
        )}>
        <Button variant="outline" onClick={close}>Cancel</Button>
      </OpenOptions>
    </Dialog>
  );
}
