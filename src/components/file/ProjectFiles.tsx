import { useRef, useState } from 'react';
import { confirmed } from '@/lib/ask';
import { toast } from '@/lib/toast';
import { useWork, type Report } from '@/components/file/Work';
import { Button, Dialog, DialogPanel } from '@/components/ui';
import { VisibleText } from '@/components/ui/VisibleText';
import type { RzwebContext } from '@/lib/rizin';
import { hasArtifact, storageRefused } from '@/lib/rizin/contextList';
import type { ProjectBundle } from '@/lib/rizin/projectBundle';
import { reasonOf } from '@/lib/rizin/projectInfo';
import { isStorageFull } from '@/lib/rizin/transaction';
import { formatSize } from '@/lib/utils/format';
import { useSettingsStore } from '@/stores';
import { savedFile, type LoadedFile } from '@/stores/fileStore';

interface Options {
  onOpen: (file: LoadedFile) => void;
  // projects were added without being opened.
  onAdded?: () => void;
  // a project of rizin itself names its file by path only.
  onDatabase?: (data: Uint8Array) => Promise<void>;
}

// a project file or an export of the library is no binary, however it comes.
export const holdsProjects = (file: File): boolean | Promise<boolean> => /\.rzwebprj$/i.test(file.name)
  || /\.zip$/i.test(file.name) && import('@/lib/rizin/library').then(({ isLibrary }) => isLibrary(file));

// the file input, its questions and its progress. the page only places the button that calls choose.
export function useProjectFiles({ onOpen, onAdded, onDatabase }: Options) {
  const usualDepth = useSettingsStore(({ noAnalysis, analysisDepth }) => noAnalysis ? 0 : analysisDepth);
  const input = useRef<HTMLInputElement>(null);
  const work = useWork('Opening project files');
  const [question, setQuestion] = useState<{ bundle: ProjectBundle; from: string; copy: RzwebContext } | null>(null);

  const run = (text: string, task: (stop: AbortSignal, report: Report) => Promise<unknown>) =>
    work.run(text, task).catch(error => void toast.error(reasonOf(error)));

  async function openInMemory(bundle: ProjectBundle) {
    const { memoryFile } = await import('@/lib/rizin/projectImport');
    const { originalHash, workingHash } = bundle.metadata ?? {};
    const file = await memoryFile(bundle, usualDepth);
    if (originalHash !== workingHash) toast.warning('The byte edits of this project are part of its file now', { description: 'They cannot be undone in a private tab.' });
    onOpen(file);
  }

  async function add(bundle: ProjectBundle, from: string) {
    let full = false;
    await run('Checking ' + bundle.name, async (signal, report) => {
      const { importProjectContext } = await import('@/lib/rizin/projectImport');
      const onProgress = (done: number) => report(done, bundle.original!.size, 'Reading ' + bundle.name);
      try {
        onOpen(savedFile(await importProjectContext(bundle, usualDepth, { signal, onProgress }, { origin: { kind: 'import', name: from } })));
      } catch (error) {
        if (!isStorageFull(error)) throw error;
        full = true;
      }
    });
    if (full && await confirmed(`There is no room for ${bundle.name} in this browser`, {
      accept: 'Open in memory', text: 'It is not saved then: export it again before you close it. Or free space under Project storage and open the project file again.',
    })) await run('Opening ' + bundle.name, () => openInMemory(bundle));
  }

  const openCopy = (copy: RzwebContext, bundle: ProjectBundle) => run('Opening ' + copy.name, async () => {
    const { keepAttached } = await import('@/lib/rizin/library');
    await keepAttached(bundle);
    if (!await hasArtifact(copy.artifactHash)) throw new Error('The original file of the saved project is missing.');
    onOpen(savedFile(copy));
  });

  async function addLibrary(zip: File, signal: AbortSignal, report: Report) {
    const { importLibrary, skippedText } = await import('@/lib/rizin/library');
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

  async function read(file: File) {
    await run('Reading ' + file.name, async (stop, report) => {
      const { isLibraryExport } = await import('@/lib/rizin/library');
      if (await isLibraryExport(file)) {
        if (await storageRefused()) throw new Error('This browser saves nothing for this site, so it has no library. Unpack the export and open one of its projects.');
        return addLibrary(file, stop, report);
      }
      const { openProject } = await import('@/lib/rizin/projectImport');
      const bundle = await openProject(file);
      stop.throwIfAborted();
      if (!bundle) {
        const { notProject, projectLimit } = await import('@/lib/rizin/projectBundle');
        const wrong = notProject(file.name, new Uint8Array(await file.slice(0, 256).arrayBuffer()));
        if (wrong) throw wrong;
        if (!onDatabase) throw new Error('A raw Rizin project needs its binary. Open the binary first, then load the project from the workspace.');
        if (file.size > projectLimit) throw new Error(`${file.name} has ${formatSize(file.size)}. A Rizin project can have up to ${formatSize(projectLimit)}.`);
        return onDatabase(new Uint8Array(await file.arrayBuffer()));
      }
      await take(bundle, file.name);
    });
  }

  // a project that was read already, from a file or a link.
  async function take(bundle: ProjectBundle, from: string) {
    if (await storageRefused()) return openInMemory(bundle);
    const { savedCopy } = await import('@/lib/rizin/library');
    const copy = await savedCopy(bundle);
    if (copy) setQuestion({ bundle, from, copy });
    else await add(bundle, from);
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
      {work.view}
      {question && <Dialog open onOpenChange={() => setQuestion(null)}>
        <DialogPanel width="sm" title={<><span translate="no"><VisibleText text={question.copy.name} /></span> is already in the library</>}
          text={`The saved project has the same file and analysis as this project file. It was last changed on ${new Date(question.copy.updatedAt).toLocaleString()}.`}
          actions={<>
            <Button variant="outline" onClick={() => answer(() => add(question.bundle, question.from))}>Keep both</Button>
            <Button onClick={() => answer(() => openCopy(question.copy, question.bundle))}>Open the saved one</Button>
          </>} />
      </Dialog>}
    </>
  );
  return { choose: () => input.current?.click(), read, open: (bundle: ProjectBundle, from: string) => run('Opening ' + bundle.name, () => take(bundle, from)), busy: work.busy, view };
}
