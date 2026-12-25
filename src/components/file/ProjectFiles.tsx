import { useRef, useState, type ChangeEvent } from 'react';
import { toast } from 'sonner';
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Progress } from '@/components/ui';
import type { RzwebContext } from '@/lib/rizin';
import { hasArtifact } from '@/lib/rizin/contextStore';
import { importLibrary, isLibraryExport, keepAttached, maxLibraryBytes, savedCopy, skippedText } from '@/lib/rizin/library';
import type { ProjectBundle } from '@/lib/rizin/projectBundle';
import { importProjectContext, openProject } from '@/lib/rizin/projectImport';
import { useSettingsStore } from '@/stores';
import { savedFile, type LoadedFile } from '@/stores/fileStore';

interface Options {
  onOpen: (file: LoadedFile) => void;
  // projects were added without being opened.
  onAdded?: () => void;
  // a project of rizin itself names its file by path only.
  onDatabase?: (data: Uint8Array) => Promise<void>;
}

interface Work {
  text: string;
  done: number;
  total: number;
  stop: AbortController;
}

// the file input, its questions and its progress. the page only places the button that calls choose.
export function useProjectFiles({ onOpen, onAdded, onDatabase }: Options) {
  const usualDepth = useSettingsStore(({ noAnalysis, analysisDepth }) => noAnalysis ? 0 : analysisDepth);
  const input = useRef<HTMLInputElement>(null);
  const [work, setWork] = useState<Work | null>(null);
  const [question, setQuestion] = useState<{ bundle: ProjectBundle; from: string; copy: RzwebContext } | null>(null);

  async function run(text: string, task: (stop: AbortSignal, progress: (done: number, total: number) => void) => Promise<unknown>) {
    const stop = new AbortController();
    let state: Work = { text, stop, done: 0, total: 0 };
    setWork(state);
    try {
      await task(stop.signal, (done, total) => setWork(state = { ...state, done, total, text: `Adding project ${done + 1} of ${total}` }));
    } catch (error) {
      if (!stop.signal.aborted) toast.error(error instanceof Error ? error.message : 'Unable to open the selected project file.');
      else if (state.total) toast.info(`Stopped at project ${state.done + 1} of ${state.total}. The ones before it are in the library.`);
    } finally {
      setWork(null);
    }
  }

  const add = (bundle: ProjectBundle, from: string) => run('Checking ' + bundle.name, async stop => {
    onOpen(savedFile(await importProjectContext(bundle, usualDepth, stop, { origin: { kind: 'import', name: from } })));
  });

  const openCopy = (copy: RzwebContext, bundle: ProjectBundle) => run('Opening ' + copy.name, async () => {
    await keepAttached(bundle);
    if (!await hasArtifact(copy.artifactHash)) throw new Error('The original file of the saved project is missing.');
    onOpen(savedFile(copy));
  });

  async function read(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    await run('Reading ' + file.name, async (stop, progress) => {
      if (file.size > maxLibraryBytes) throw new Error('Choose a project or library export up to 300 MiB.');
      const bytes = new Uint8Array(await file.arrayBuffer());
      stop.throwIfAborted();
      if (isLibraryExport(bytes)) {
        try {
          const { added, known, skipped } = await importLibrary(bytes, usualDepth, { signal: stop, onProgress: progress });
          const message = [`${added} added`, known && `${known} already in the library`, skipped.length && `${skipped.length} skipped`]
            .filter(Boolean).join(', ');
          if (skipped.length) toast.warning(message, { description: skippedText(skipped), duration: Infinity });
          else toast.success(message);
        } finally {
          onAdded?.();
        }
        return;
      }
      const bundle = await openProject(bytes);
      if (!bundle) {
        if (!onDatabase) throw new Error('A raw Rizin project needs its binary. Open the binary first, then load the project from the workspace.');
        return onDatabase(bytes);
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
      {work && <Dialog open onOpenChange={() => work.stop.abort(new DOMException('Cancelled', 'AbortError'))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Opening project files</DialogTitle>
            <DialogDescription role="status" className="break-words">{work.text}</DialogDescription>
          </DialogHeader>
          {work.total > 0 && <Progress aria-label="Projects added" value={work.done} max={work.total} />}
          <DialogFooter>
            <Button variant="outline" disabled={work.stop.signal.aborted}
              onClick={() => work.stop.abort(new DOMException('Cancelled', 'AbortError'))}>Cancel</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}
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
  return { choose: () => input.current?.click(), busy: !!work, view };
}
