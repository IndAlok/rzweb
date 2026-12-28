import type { RzwebContext } from '../context/types';
import type { RevisionMeta } from './contextStore';
import { address64 } from '../../../mcp/src/location';
import { programName } from '../../../mcp/src/names';
import { targetLabel } from '../../../mcp/src/target';

export function filterProjects(contexts: RzwebContext[], query: string, archived: boolean, more: (context: RzwebContext) => string = () => '') {
  const terms = query.trim().toLowerCase().split(/\s+/);
  return contexts
    .filter((c) => {
      const fields = [c.name, c.artifactHash, ...(c.tags ?? []).map((tag) => '#' + tag), more(c)].join(' ').toLowerCase();
      return !!c.archived === archived && terms.every((term) => fields.includes(term));
    })
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt);
}

export function parseTags(text: string) {
  return [
    ...new Set(
      text
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  ];
}

export { reasonOf } from '../reasons';

export function placeText({ target, loadBase, options }: Pick<RzwebContext, 'target' | 'loadBase' | 'options'>) {
  const place = target ? `${targetLabel(target)} @ ${address64(target.base)}` + (target.regions ? `, ${target.regions.length} regions` : '')
    : loadBase && 'Base ' + loadBase;
  return [place, options?.line].filter(Boolean).join(', ') || undefined;
}

const revisionNames = {
  open: 'Opened again', analysis: 'Analysis', edits: 'Edits', manual: 'Snapshot', park: 'Park', restore: 'Restore',
};

// 0.9.1 saves 'open' on every visit. only the first has no parent.
export function revisionName({ reason, parentId }: Pick<RevisionMeta, 'reason' | 'parentId'>) {
  return reason === 'open' && !parentId ? 'Initial project' : revisionNames[reason];
}

const origins = { fork: 'Fork of ', member: 'From ', import: 'Imported from ' };

export function originText({ origin, editedFrom }: Pick<RzwebContext, 'origin' | 'editedFrom'>) {
  return [origin && origins[origin.kind] + origin.name, editedFrom && (origin ? 'edited' : 'Edited') + ' before import, original not included']
    .filter(Boolean).join(', ') || undefined;
}

export async function originalOf(ctx: RzwebContext) {
  const { getArtifact } = await import('./contextStore');
  const artifact = await getArtifact(ctx.artifactHash);
  if (!artifact) throw new Error('The original file of this project is no longer stored.');
  return new File([artifact.data as BlobPart], programName(ctx.name, ctx.ending));
}
