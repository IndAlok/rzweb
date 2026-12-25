import { toast } from 'sonner';
import { Button } from '@/components/ui';
import type { RizinInstance, RzwebContext } from '@/lib/rizin';
import type { FilesChange, ListedFile } from '@/lib/rizin/sessionFiles';
import { libraryFile } from '../../../mcp/src/libraries';
import { projectPath } from '../../../mcp/src/projectFiles';

interface Props {
  rizin: RizinInstance;
  name: string;
  files: ListedFile[];
  projects: RzwebContext[];
  onOpen: (file: ListedFile) => void;
}

// says which saved project holds a library that the program needs.
export function LibraryLink({ rizin, name, files, projects, onOpen }: Props) {
  const file = libraryFile(files, name);
  const change = (next: FilesChange) => rizin.projectFiles(next).catch(error => toast.error(error instanceof Error ? error.message : String(error)));
  if (file) {
    const project = projects.find(({ id, artifactHash }) => id === file.projectId && artifactHash === file.sha256);
    return (
      <div className="flex flex-wrap items-center gap-2 p-2">
        <span className="break-all">Linked to {project?.name ?? file.path} · SHA-256 {file.sha256.slice(0, 12)}</span>
        <Button size="sm" variant="outline" onClick={() => onOpen(file)}>Open library</Button>
        <Button size="sm" variant="outline" onClick={() => void change({ remove: file.path })}>Remove link</Button>
      </div>
    );
  }
  const same = projectPath(name).toLowerCase();
  const offered = projects.filter(({ target }) => !target).sort((a, b) =>
    Number(b.name.toLowerCase() === same) - Number(a.name.toLowerCase() === same) || b.updatedAt - a.updatedAt);
  return (
    <div className="flex flex-wrap items-center gap-2 p-2">
      <span className="text-muted-foreground">Not linked, so its functions cannot be opened from here.</span>
      {rizin.temporary || !offered.length ? <span>Add the library with Add files above, under the name {name}.</span>
        : <select aria-label={'Saved project of ' + name} className="max-w-64 rounded border bg-background p-1" value="" onChange={event => {
          const project = offered.find(({ id }) => id === event.target.value);
          if (project) void change({ link: { path: projectPath(name), role: 'library', sha256: project.artifactHash, size: project.fileSize, addedAt: Date.now(), projectId: project.id } });
        }}>
          <option value="">Link a saved project</option>
          {offered.map(({ id, name, artifactHash }) => <option key={id} value={id}>{name} · {artifactHash.slice(0, 8)}</option>)}
        </select>}
    </div>
  );
}
