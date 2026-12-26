import { Ellipsis, Search } from 'lucide-react';
import { Suspense, useMemo, useState, type RefObject } from 'react';
import { ProjectStorage } from '@/components/file/ProjectStorage';
import { Button, MenuButton, type MenuEntry } from '@/components/ui';
import { lazyView } from '@/components/ui/lazyView';
import { askText, confirmed } from '@/lib/ask';
import type { RzwebContext } from '@/lib/context/types';
import type { ProjectCard } from '@/lib/rizin/contextList';
import type { updateContext } from '@/lib/rizin/contextStore';
import { namedText, reasonOf } from '@/lib/reasons';
import { filterProjects, originalOf, parseTags } from '@/lib/rizin/projectInfo';
import { toast } from '@/lib/toast';
import { counted, formatSize } from '@/lib/utils/format';
import { projectName } from '../../../mcp/src/names';
import { useSettingsStore, type SortKey } from '@/stores/settingsStore';
import { forgetProjectSession } from '@/stores/sessionStore';
import { useTabStore } from '@/stores/tabStore';
import { SOURCE } from './homeMenus';
import { ProjectTable } from './ProjectTable';
import { formatOf, sortProjects } from './projectText';

const store = () => import('@/lib/rizin/contextStore');
const update = async (...change: Parameters<typeof updateContext>) => (await store()).updateContext(...change);
const ProjectDialog = lazyView(() => import('./ProjectDialog').then(m => m.ProjectDialog));

const SAMPLE_SOURCE = SOURCE + '/blob/main/samples/harbour.c';
const SORTS: [SortKey, string, boolean][] = [
  ['opened', 'Last opened', true], ['name', 'Name', false], ['format', 'Format', false], ['functions', 'Functions', true], ['size', 'Size', true],
];

interface Props {
  projects?: RzwebContext[];
  cards: Map<string, ProjectCard>;
  problem: string;
  // the browser keeps nothing for this site.
  refused: boolean;
  refresh: () => void;
  // the project that is being read.
  opening: string | null;
  exporting: boolean;
  storage: RefObject<HTMLDetailsElement | null>;
  onOpen: (project: RzwebContext) => void;
  onExport: (projects: RzwebContext[]) => void;
  onAgain: (question: { file: File; source: RzwebContext }) => void;
  onSample: () => void;
}

export function Library({ projects, cards, problem, refused, refresh, opening, exporting, storage, onOpen, onExport, onAgain, onSample }: Props) {
  const sort = useSettingsStore(settings => settings.librarySort);
  const setSort = useSettingsStore(settings => settings.setLibrarySort);
  const [filter, setFilter] = useState('');
  const [archived, setArchived] = useState(false);
  const [looking, setLooking] = useState<RzwebContext | null>(null);
  const all = projects ?? [];
  const [chosen, others] = useMemo(() => [archived, !archived].map(archive => filterProjects(projects ?? [], filter, archive, project => formatOf(project, cards.get(project.id)).join(' ') + ' ' + (project.notes ?? ''))),
    [projects, cards, filter, archived]);
  const shown = useMemo(() => sortProjects(chosen, cards, sort), [chosen, cards, sort]);
  const away = all.filter(project => project.archived).length;
  const here = archived ? away : all.length - away;
  const searched = filter.trim();
  // the same search would find these in the other list.
  const elsewhere = searched && others.length ? `${counted(others.length, archived ? 'active project' : 'archived project')} ${others.length === 1 ? 'matches' : 'match'}` : '';
  const other = <Button size="sm" variant="outline" className="shrink-0" onClick={() => setArchived(!archived)}>{archived ? 'Show active' : 'Show archived'}</Button>;

  // changes a project and reads the list again. the reason of a failure follows what was tried.
  const change = async (what: string, act: () => Promise<unknown>) => {
    try {
      await act();
      refresh();
    } catch (error) {
      toast.error([what, reasonOf(error)].filter(Boolean).join(' '));
    }
  };
  const rename = (project: RzwebContext) => askText('Project name', {
    accept: 'Rename', value: project.name, take: async text => {
      const name = namedText(text);
      await update(project.id, { name });
      // its tab may still be open.
      const { tabs, replaceProject } = useTabStore.getState();
      const tab = tabs.find(({ id }) => id === project.id);
      if (tab) replaceProject(tab.id, { ...tab.file, name: projectName(name) });
      refresh();
    },
  });
  const fork = (project: RzwebContext) => change('Unable to fork project.', async () => {
    if (!await (await store()).forkContext(project.id)) throw new Error('The project or its original file is no longer stored.');
  });
  const editTags = ({ id, tags }: RzwebContext) => askText('Tags separated by commas', {
    value: tags?.join(', ') ?? '', take: async text => {
      await update(id, { tags: parseTags(text) });
      refresh();
    },
  });
  const remove = async ({ id, name, artifactHash }: RzwebContext) => {
    const shared = all.some(other => other.id !== id && other.artifactHash === artifactHash);
    if (!await confirmed(`Delete project “${projectName(name)}”?`, {
      accept: 'Delete', danger: true, text: 'Its notes and snapshots are deleted too. ' + (shared ? 'The saved file stays, because another project uses it.' : 'So is the copy of the file in this browser. The file that you opened stays on your disk.'),
    })) return;
    await change('Unable to delete that project.', async () => {
      await (await store()).deleteContext(id);
      forgetProjectSession(id);
      useTabStore.getState().closeTab(id);
    });
  };
  const entries = (project: RzwebContext): MenuEntry[] => [
    { label: 'Open', keys: 'Enter', run: () => onOpen(project) },
    { label: 'Open in another way', run: () => void originalOf(project).then(file => onAgain({ file, source: project }), error => toast.error(reasonOf(error))) },
    null,
    { label: project.pinned ? 'Unpin' : 'Pin', run: () => void change('', () => update(project.id, { pinned: !project.pinned })) },
    { label: 'Rename', run: () => void rename(project) },
    { label: 'Edit tags', run: () => void editTags(project) },
    { label: 'Notes and history', run: () => setLooking(project) },
    null,
    { label: 'Fork', run: () => void fork(project) },
    { label: 'Export', run: () => onExport([project]), blocked: exporting ? 'Another export is running.' : undefined },
    { label: project.archived ? 'Unarchive' : 'Archive', run: () => void change('', () => update(project.id, { archived: !project.archived })) },
    null,
    { label: 'Delete project', run: () => void remove(project), danger: true },
  ];
  const more = (): MenuEntry[] => [
    { label: 'Sort by', items: () => SORTS.map(([by, label, descending]) => ({ label, choice: true, checked: sort.by === by, run: () => setSort({ by, descending }) })) },
    { label: archived ? 'Show active' : 'Show archived', hint: String(archived ? all.length - away : away), run: () => setArchived(!archived) },
    null,
    { label: 'Export matches', run: () => onExport(shown), blocked: exporting ? 'Another export is running.' : shown.length ? undefined : 'No project is shown.' },
  ];

  const size = useMemo(() => [...new Map((projects ?? []).map(({ artifactHash, fileSize }) => [artifactHash, fileSize])).values()].reduce((sum, bytes) => sum + bytes, 0), [projects]);
  return (
    <section aria-labelledby="library-title" data-pane="" aria-busy={!projects && !problem && !refused} className="relative min-w-0 px-7 py-6 max-sm:px-4 max-sm:py-5 md:overflow-y-auto md:pr-[18px] md:[scrollbar-gutter:stable]">
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 id="library-title" className="text-lg font-semibold">Library</h2>
        {!!all.length && <>
          <p role="status" className="min-w-0 flex-1 text-ink-3 max-md:basis-[180px]">
            {searched ? `${shown.length} of ${counted(here, 'project')}` : archived ? counted(here, 'project') + ' in the archive' : `${counted(here, 'project')}, ${formatSize(size)} of files`}
            {exporting && ', packing…'}
          </p>
          <label className="flex h-control w-[200px] items-center gap-2 rounded border border-edge bg-sheet pl-2 text-ink-3 focus-within:outline focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-ink max-xl:order-1 max-xl:w-full max-sm:h-11">
            <Search size={14} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
            <input type="search" aria-label="Search projects" placeholder="Name, format, tag or hash" className="h-full min-w-0 flex-1 bg-transparent text-ink outline-0 max-sm:text-base"
              value={filter} onChange={event => setFilter(event.target.value)} />
          </label>
          <MenuButton label="Library" entries={more}>
            {props => <Button size="icon-sm" variant="ghost" className="pointer-coarse:h-11 pointer-coarse:w-11" {...props} title="More" aria-label="More for the library"><Ellipsis size={16} strokeWidth={1.75} aria-hidden="true" /></Button>}
          </MenuButton>
        </>}
      </div>
      {problem && (
        <div role="alert" className="flex items-center justify-between gap-3 border-y border-rule py-2">
          <span className="text-danger">{problem}</span>
          <Button size="sm" variant="outline" onClick={refresh}>Retry</Button>
        </div>
      )}
      {refused && <p className="border-t border-rule pt-3 text-ink-2">There is no library here, because this browser saves nothing for this site. A project that you exported opens with Open project.</p>}
      {!projects && !problem && !refused && (
        <div aria-hidden="true" className="late border-t border-rule">
          {[0, 1, 2].map(row => <div key={row} className="flex h-[39px] items-center gap-4 border-b border-rule"><span className="h-4 w-[13%] bg-line" /><span className="h-2 w-1/4 bg-line" /></div>)}
        </div>
      )}
      {projects?.length === 0 && !problem && (
        <div className="grid gap-1 border-t border-rule pt-3 text-ink-2">
          <p>Every file that you open becomes a project in this list.</p>
          <p>A project keeps names, comments, edits and the finished analysis.</p>
          <p>No file at hand? <button type="button" className="text-ink underline underline-offset-2 hover:decoration-2" onClick={onSample}>Open the sample</button>, a small program with its <a href={SAMPLE_SOURCE} target="_blank" rel="noreferrer" className="text-ink underline underline-offset-2 hover:decoration-2">source</a>.</p>
        </div>
      )}
      {!!shown.length && <ProjectTable projects={shown} cards={cards} sort={sort} opening={opening} onOpen={onOpen} entries={entries}
        onSort={by => setSort({ by, descending: sort.by === by ? !sort.descending : SORTS.find(([key]) => key === by)![2] })} />}
      {!!all.length && !shown.length && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-rule py-3">
          <p className="min-w-0 text-ink-2 [overflow-wrap:anywhere]">{searched ? `No ${archived ? 'archived ' : elsewhere && 'active '}project matches “${searched}”.${elsewhere && ` ${elsewhere}.`}` : archived ? 'No project is archived.' : 'Every project is archived.'}</p>
          {(!searched || elsewhere) && other}
          {searched && <Button size="sm" variant="outline" className="shrink-0" onClick={() => setFilter('')}>Clear filter</Button>}
        </div>
      )}
      {!!shown.length && elsewhere && <div className="flex items-center gap-3 py-3"><p className="min-w-0 text-ink-2">{elsewhere} as well.</p>{other}</div>}
      {!refused && <ProjectStorage box={storage} onChange={refresh} />}
      {looking && <Suspense fallback={null}><ProjectDialog project={looking} close={() => { setLooking(null); refresh(); }} /></Suspense>}
    </section>
  );
}
