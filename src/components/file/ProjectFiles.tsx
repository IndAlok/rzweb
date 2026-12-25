import { useRef, useState } from 'react';
import { confirmed } from '@/lib/ask';
import { toast } from '@/lib/toast';
import { Button, Dialog, DialogPanel, Progress } from '@/components/ui';
import type { RzwebContext } from '@/lib/rizin';
import { hasArtifact, storageRefused } from '@/lib/rizin/contextStore';
import type { ProjectBundle } from '@/lib/rizin/projectBundle';
import { isStorageFull } from '@/lib/rizin/transaction';
import { useSettingsStore } from '@/stores';
import { memoryFile, savedFile, type LoadedFile } from '@/stores/fileStore';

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

  function openInMemory(bundle: ProjectBundle) {
    const { originalHash, workingHash } = bundle.metadata ?? {};
    if (originalHash !== workingHash) toast.warning('The byte edits of this project are part of its file now', { description: 'They cannot be undone in a private tab.' });
    onOpen(memoryFile(bundle, usualDepth));
  }

  async function add(bundle: ProjectBundle, from: string) {
    let full = false;
    await run('Checking ' + bundle.name, async stop => {
      const { importProjectContext } = await import('@/lib/rizin/projectImport');
      try {
        onOpen(savedFile(await importProjectContext(bundle, usualDepth, stop, { origin: { kind: 'import', name: from } })));
      } catch (error) {
        if (!isStorageFull(error)) throw error;
        full = true;
      }
    });
    if (full && await confirmed(`There is no room for ${bundle.name} in this browser`, {
      accept: 'Open in memory', text: 'It is not saved then: export it again before you close it. Or free space under Project storage and open the project file again.',
    })) openInMemory(bundle);
  }

  const openCopy = (copy: RzwebContext) => run('Opening ' + copy.name, async () => {
    if (!await hasArtifact(copy.artifactHash)) throw new Error('The original file of the saved project is missing.');
    onOpen(savedFile(copy));
  });

  async function read(file: File) {
    await run('Reading ' + file.name, async (stop, progress) => {
      const { importLibrary, isLibraryExport, maxLibraryBytes, savedCopy, skippedText } = await import('@/lib/rizin/library');
      if (file.size > maxLibraryBytes) throw new Error('Choose a project or library export up to 300 MiB.');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const refused = await storageRefused();
      stop.throwIfAborted();
      if (isLibraryExport(bytes)) {
        if (refused) throw new Error('This browser saves nothing for this site, so it has no library. Unpack the export and open one of its projects.');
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
      const { openProject } = await import('@/lib/rizin/projectImport');
      const bundle = await openProject(bytes);
      if (!bundle) {
        if (!onDatabase) throw new Error('A raw Rizin project needs its binary. Open the binary first, then load the project from the workspace.');
        return onDatabase(bytes);
      }
      if (refused) return openInMemory(bundle);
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
        onChange={event => {
          const [file] = event.target.files ?? [];
          event.target.value = '';
          if (file) void read(file);
        }} />
      {work && <Dialog open onOpenChange={() => work.stop.abort(new DOMException('Cancelled', 'AbortError'))}>
        <DialogPanel width="sm" title="Opening project files" text={<span role="status">{work.text}</span>}
          actions={<Button variant="outline" disabled={work.stop.signal.aborted}
            onClick={() => work.stop.abort(new DOMException('Cancelled', 'AbortError'))}>Cancel</Button>}>
          {work.total > 0 && <Progress label="Projects added" value={work.done} max={work.total} />}
        </DialogPanel>
      </Dialog>}
      {question && <Dialog open onOpenChange={() => setQuestion(null)}>
        <DialogPanel width="sm" title={<><span translate="no">{question.copy.name}</span> is already in the library</>}
          text={`The saved project has the same file and analysis as this project file. It was last changed on ${new Date(question.copy.updatedAt).toLocaleString()}.`}
          actions={<>
            <Button variant="outline" onClick={() => answer(() => add(question.bundle, question.from))}>Keep both</Button>
            <Button onClick={() => answer(() => openCopy(question.copy))}>Open the saved one</Button>
          </>} />
      </Dialog>}
    </>
  );
  return { choose: () => input.current?.click(), read, busy: !!work, view };
}
