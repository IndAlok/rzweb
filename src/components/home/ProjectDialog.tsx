import { ProjectNotes } from '@/components/file/ProjectNotes';
import { RevisionHistory } from '@/components/file/RevisionHistory';
import { Dialog, DialogPanel } from '@/components/ui';
import { VisibleText } from '@/components/ui/VisibleText';
import type { RzwebContext } from '@/lib/context/types';
import { restoreRevision } from '@/lib/rizin/contextStore';
import { projectName } from '../../../mcp/src/names';

// a project that is not open, with what was written about it and its saved states.
export function ProjectDialog({ project, close }: { project: RzwebContext; close: () => void }) {
  return (
    <Dialog open onOpenChange={close}>
      <DialogPanel title="Notes and history" text={<span translate="no"><VisibleText text={projectName(project.name)} /></span>} tall>
        <div className="grid grid-cols-1 gap-4">
          <p className="text-ink-2">SHA-256 <span translate="no" className="font-mono text-xs text-ink [overflow-wrap:anywhere]">{project.artifactHash}</span></p>
          <ProjectNotes contextId={project.id} />
          <RevisionHistory contextId={project.id} disabled={project.job === 'analyzing'} restore={async id => {
            if (!await restoreRevision(project.id, id)) throw new Error('This revision is no longer stored.');
          }} />
        </div>
      </DialogPanel>
    </Dialog>
  );
}
