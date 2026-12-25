import { Button, Dialog, DialogPanel } from '@/components/ui';
import { DataTable, type TableControls } from '@/components/ui/DataTable';
import type { ExtensionQuestion } from '@/hooks';
import { duration, type TitledResult } from '@/lib/extensions';
import { accessNames } from '@/lib/rizin/scriptApi';
import { formatSize } from '@/lib/utils';
import { downloadBytes } from '@/lib/utils/download';

export function ExtensionDialog({ extension, before, temporary, allow, close }: ExtensionQuestion & { close: () => void }) {
  const { name, version, kind, access, seconds, megabytes } = extension;
  return (
    <Dialog open onOpenChange={close}>
      <DialogPanel role="alertdialog" width="sm" title={`Run the extension “${name}”?`}
        text={<div className="grid gap-2">
          {before && <p className="text-ink">Its text is not the one that you allowed before.</p>}
          <p>Version {version}. {kind === 'panel' ? 'It shows a table.' : 'It makes a file that you can download.'}</p>
          <p>{access.length ? 'In this project it can' : 'It reads nothing of this project.'}</p>
          {access.length > 0 && (
            <ul className="list-disc pl-5 text-ink">
              {access.map(item => <li key={item}>{accessNames[item]}{before && !before.access.includes(item) && ' (new)'}</li>)}
            </ul>
          )}
          <p>It cannot reach the network, other projects or your files. It is stopped after {duration(seconds)}, or when its
            output is larger than {megabytes} MiB.</p>
          <p>Once allowed, it runs in {temporary ? 'this tab' : 'every project'} without this question until its text changes.</p>
        </div>}
        actions={<>
          <Button variant="outline" onClick={close}>Cancel</Button>
          <Button onClick={() => { close(); allow(); }}>Allow and run</Button>
        </>} />
    </Dialog>
  );
}

export function ExtensionOutput({ result, controls }: { result: TitledResult; controls: TableControls }) {
  if ('rows' in result) {
    const { title, version, columns, rows } = result;
    return <DataTable heading {...controls} title={title} columns={columns} rows={rows} about="extension"
      options={{ Extension: title + ' ' + version }} empty="The extension returned no rows." />;
  }
  return (
    <div className="flex items-center gap-3 px-3 py-2">
      <span className="break-all font-mono text-xs">{result.name}</span>
      <span className="text-ink-2">{formatSize(result.content.length)}</span>
      <Button size="sm" variant="outline" onClick={() => downloadBytes(result.content, result.name)}>
        Download
      </Button>
    </div>
  );
}
