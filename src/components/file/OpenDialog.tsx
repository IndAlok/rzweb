import { useRef, useState } from 'react';
import { OpenOptions } from '@/components/file/OpenOptions';
import { Button, Dialog, DialogPanel } from '@/components/ui';
import type { RzwebContext } from '@/lib/rizin';
import type { LoadedFile } from '@/stores/fileStore';

interface Props {
  file: File;
  privately?: boolean;
  source?: RzwebContext;
  onOpen: (file: LoadedFile) => void;
  close: () => void;
}

export function OpenDialog({ file, privately = false, source, onOpen, close }: Props) {
  const [temporary, setTemporary] = useState(privately);
  const openButton = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open onOpenChange={close}>
      <OpenOptions file={file} temporary={temporary} onTemporary={setTemporary} source={source} onOpen={onOpen} openButton={openButton}
        frame={(options, actions, listed) => (
          <DialogPanel title={<>Open <span translate="no">{file.name}</span></>} focusFirst={openButton} actions={actions}
            text={source ? 'Opens the original file again as a new project. Notes, tags and saved searches come along. Names, comments and bookmarks belong to the old addresses and stay in the project they are in.'
              : listed ? 'Choose a file inside it, or open it as a whole.' : 'Check how Rizin reads the file, or choose another way.'}>{options}</DialogPanel>
        )}>
        <Button variant="outline" onClick={close}>Cancel</Button>
      </OpenOptions>
    </Dialog>
  );
}
