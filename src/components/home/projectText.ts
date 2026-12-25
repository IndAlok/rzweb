import type { RzwebContext } from '@/lib/context/types';
import { FILLS, KINDS, type BandKind } from '@/lib/band';
import type { ProjectCard } from '@/lib/rizin/contextStore';
import { originText, placeText } from '@/lib/rizin/projectInfo';
import { counted, plainText } from '@/lib/utils/format';
import type { LibrarySort } from '@/stores/settingsStore';
import { targetLabel } from '../../../mcp/src/target';

type Cards = Map<string, ProjectCard>;

// format and processor, then what else is known.
export function formatOf({ target }: RzwebContext, card?: ProjectCard): [string, string] {
  if (target) return ['Raw bytes', targetLabel(target)];
  const [format = '', processor = '', ...rest] = card?.format ?? [];
  return [(format + ' ' + processor).trim(), rest.filter(word => word !== '64-bit' || !processor.includes('64')).join(', ')];
}

// true when somebody should look at it.
export function stateOf({ job, jobDetail, currentRevisionId, pinned }: RzwebContext, card?: ProjectCard): [string, boolean] {
  const { edits } = card ?? {};
  const words = [
    // a row says itself why an analysis failed.
    job === 'analyzing' ? 'analyzing' : !currentRevisionId && !jobDetail && 'not analyzed',
    edits ? counted(edits, 'edit') : edits === null && 'edited',
    pinned && 'pinned',
  ];
  return [words.filter(Boolean).join(', '), !!edits || edits === null];
}

export const detailsOf = (project: RzwebContext) => [
  // the start page closed every project of its own window.
  project.job === 'analyzing' ? 'The analysis runs in another window.' : '',
  [project.tags?.map(tag => '#' + tag).join(' '), originText(project), project.target ? undefined : placeText(project)].filter(Boolean).join(', '),
  project.notes?.trim().split('\n', 1)[0].slice(0, 300) ?? '',
].filter(Boolean).map(plainText);

const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

export function openedText(at: number, now = new Date()) {
  const date = new Date(at);
  if (now.getTime() - at < 60_000) return 'just now';
  const days = Math.round((midnight(now) - midnight(date)) / 86_400_000);
  if (days < 1) return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (days === 1) return 'yesterday';
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

export function sortProjects(projects: RzwebContext[], cards: Cards, { by, descending }: LibrarySort) {
  const opened = (project: RzwebContext) => cards.get(project.id)?.opened ?? project.updatedAt;
  const value = {
    name: ({ name }: RzwebContext) => name, format: (project: RzwebContext) => formatOf(project, cards.get(project.id)).join(' '),
    functions: ({ id }: RzwebContext) => cards.get(id)?.functions, size: ({ fileSize }: RzwebContext) => fileSize, opened,
  }[by];
  const compare = (a: string | number, b: string | number) => typeof a === 'string' ? a.localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' }) : a - Number(b);
  return projects.slice().sort((a, b) => {
    const [first, second] = [value(a), value(b)];
    // what is not known comes last, whatever the direction is.
    const order = first === undefined || second === undefined ? Number(first === undefined) - Number(second === undefined)
      : compare(first, second) * (descending ? -1 : 1);
    return Number(!!b.pinned) - Number(!!a.pinned) || order || opened(b) - opened(a);
  });
}

const WORDS: Record<BandKind, string> = { none: 'headers', meta: 'headers', data: 'data', code: 'code', text: 'text', library: 'library code', function: 'functions' };

// the fingerprint in words.
export function contentsText({ kinds, levels }: ProjectCard = {}) {
  if (!kinds) return levels ? 'Its parts are known once it was opened' : 'Not read yet';
  const shares = new Map<string, number>();
  for (const kind of kinds) shares.set(WORDS[KINDS[kind]], (shares.get(WORDS[KINDS[kind]]) ?? 0) + 100 / kinds.length);
  return [...shares].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([word, share]) => `${word} ${Math.round(share)} %`).join(', ');
}

// the colours of the band, as a background that follows the theme by itself.
export function fingerprint({ kinds, levels }: ProjectCard = {}) {
  if (!levels) return undefined;
  const width = 100 / levels.length;
  const stops = Array.from(levels, (level, i) => {
    const [colour, strength] = FILLS[kinds?.[i] ?? 1];
    return `rgb(var(${colour}) / ${(strength * (0.2 + level / 255 * 0.8)).toFixed(2)}) ${i * width}% ${(i + 1) * width}%`;
  });
  return `linear-gradient(to right, ${stops.join(', ')})`;
}
