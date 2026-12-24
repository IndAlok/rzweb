import { useRef, useState, type ChangeEvent } from 'react';
import { toast } from 'sonner';
import { useWork, type Report } from '@/components/file/Work';
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui';
import type { RzwebContext } from '@/lib/rizin';
import { hasArtifact } from '@/lib/rizin/contextStore';
import { importLibrary, isLibraryExport, keepAttached, savedCopy, skippedText } from '@/lib/rizin/library';
import { projectLimit, type ProjectBundle } from '@/lib/rizin/projectBundle';
import { importProjectContext, openProject } from '@/lib/rizin/projectImport';
import { formatSize } from '@/lib/utils/format';
import { useSettingsStore } from '@/stores';
import { savedFile, type LoadedFile } from '@/stores/fileStore';
import { reasonOf } from '../../../mcp/src/toolError';

interface Options {
  onOpen: (file: LoadedFile) => void;
  // projects were added without being opened.
  onAdded?: () => void;
  // a project of rizin itself names its file by path only.
  onDatabase?: (data: Uint8Array) => Promise<void>;
}

// the file input, its questions and its progress. the page only places the button that calls choose.
export function useProjectFiles({ onOpen, onAdded, onDatabase }: Options) {
  const usualDepth = useSettingsStore(({ noAnalysis, analysisDepth }) => noAnalysis ? 0 : analysisDepth);
  const input = useRef<HTMLInputElement>(null);
  const work = useWork('Opening project files');
  const [question, setQuestion] = useState<{ bundle: ProjectBundle; from: string; copy: RzwebContext } | null>(null);

  const run = (text: string, task: (stop: AbortSignal, report: Report) => Promise<unknown>) =>
    work.run(text, task).catch(error => void toast.error(reasonOf(error)));

  const add = (bundle: ProjectBundle, from: string) => run('Checking ' + bundle.name, async (signal, report) => {
    const onProgress = (done: number) => report(done, bundle.original!.size, 'Reading ' + bundle.name);
    onOpen(savedFile(await importProjectContext(bundle, usualDepth, { signal, onProgress }, { origin: { kind: 'import', name: from } })));
  });

  const openCopy = (copy: RzwebContext, bundle: ProjectBundle) => run('Opening ' + copy.name, async () => {
    await keepAttached(bundle);
    if (!await hasArtifact(copy.artifactHash)) throw new Error('The original file of the saved project is missing.');
    onOpen(savedFile(copy));
  });

  async function addLibrary(zip: File, signal: AbortSignal, report: Report) {
    let reached = '';
    const onProgress = (done: number, total: number) => {
      reached = `project ${Math.floor(done) + 1} of ${total}`;
      report(done, total, 'Adding ' + reached);
    };
    try {
      const { added, known, skipped } = await importLibrary(zip, usualDepth, { signal, onProgress });
      const message = [`${added} added`, known && `${known} already in the library`, skipped.length && `${skipped.length} skipped`]
        .filter(Boolean).join(', ');
      if (skipped.length) toast.warning(message, { description: skippedText(skipped), duration: Infinity });
      else toast.success(message);
    } catch (error) {
      if (signal.aborted && reached) toast.info(`Stopped at ${reached}. The ones before it are in the library.`);
      throw error;
    } finally {
      onAdded?.();
    }
  }

  async function read(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    await run('Reading ' + file.name, async (stop, report) => {
      if (await isLibraryExport(file)) return addLibrary(file, stop, report);
      const bundle = await openProject(file);
      stop.throwIfAborted();
      if (!bundle) {
        if (!onDatabase) throw new Error('A raw Rizin project needs its binary. Open the binary first, then load the project from the workspace.');
        if (file.size > projectLimit) throw new Error(`${file.name} has ${formatSize(file.size)} and is no project file.`);
        return onDatabase(new Uint8Array(await file.arrayBuffer()));
      }
      const copy = await savedCopy(bundle);
      if (copy) setQuestion({ bundle, from: file.name, copy });
      else await add(bundle, file.name);
    });
  }

  const answer = (task: () => Promise<void>) => {
    setQuestion(null);
    void task();
  };

  const view = (
    <>
      <input ref={input} type="file" accept=".rzdb,.rzwebprj,.zip,application/octet-stream" className="hidden"
        onChange={event => void read(event)} />
      {work.view}
      {question && <Dialog open onOpenChange={() => setQuestion(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="mr-6 break-words leading-tight">{question.copy.name} is already in the library</DialogTitle>
            <DialogDescription>
              The saved project has the same file and analysis as this project file. It was last changed on{' '}
              {new Date(question.copy.updatedAt).toLocaleString()}.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:space-x-0">
            <Button variant="outline" onClick={() => answer(() => add(question.bundle, question.from))}>Keep both</Button>
            <Button onClick={() => answer(() => openCopy(question.copy, question.bundle))}>Open the saved one</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}
    </>
  );
  return { choose: () => input.current?.click(), busy: work.busy, view };
}
