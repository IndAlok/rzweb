import { Download } from 'lucide-react';
import {
  Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui';
import type { ExtensionQuestion } from '@/hooks';
import { duration, type TitledResult } from '@/lib/extensions';
import { accessNames } from '@/lib/rizin/scriptApi';
import { formatSize } from '@/lib/utils';
import { downloadBytes } from '@/lib/utils/download';
import { NativeTable, type TableControls } from './NativeTable';

export function ExtensionDialog({ extension, before, allow, close }: ExtensionQuestion & { close: () => void }) {
  const { name, version, kind, access, seconds, megabytes } = extension;
  return (
    <Dialog open onOpenChange={close}>
      <DialogContent role="alertdialog">
        <DialogHeader className="text-left">
          <DialogTitle className="break-words leading-tight">Run the extension “{name}”?</DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-2">
              {before && <p>Its text is not the one that you allowed before.</p>}
              <p>Version {version}. {kind === 'panel' ? 'It shows a table.' : 'It makes a file that you can download.'}</p>
              <p>{access.length ? 'In this project it can' : 'It reads nothing of this project.'}</p>
              {access.length > 0 && (
                <ul className="list-disc pl-5">
                  {access.map(item => <li key={item}>{accessNames[item]}{before && !before.access.includes(item) && ' (new)'}</li>)}
                </ul>
              )}
              <p>It cannot reach the network, other projects or your files. It is stopped after {duration(seconds)}, or when its
                output is larger than {megabytes} MB.</p>
            </div>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:space-x-0">
          <Button variant="outline" onClick={close}>Cancel</Button>
          <Button onClick={() => { close(); allow(); }}>Allow and run</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ExtensionOutput({ result, controls }: { result: TitledResult; controls: TableControls }) {
  if ('rows' in result) {
    const { title, version, columns, rows } = result;
    return <NativeTable {...controls} title={title} columns={columns} rows={rows} about="extension"
      options={{ Extension: title + ' ' + version }} empty="The extension returned no rows." />;
  }
  return (
    <div className="flex items-center gap-3 p-3 text-xs">
      <span className="break-all font-mono">{result.name}</span>
      <span className="text-muted-foreground">{formatSize(result.content.length)}</span>
      <Button size="sm" variant="outline" onClick={() => downloadBytes(result.content, result.name)}>
        <Download className="mr-1 h-3.5 w-3.5" /> Download
      </Button>
    </div>
  );
}
