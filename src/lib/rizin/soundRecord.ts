import type { ContextRevision, RzwebContext } from '../context/types';
import { address64 } from '../../../mcp/src/location';
import type { StoredImage } from '../../../mcp/src/revisionImage';
import { validateTarget } from '../../../mcp/src/target';

export const cardKey = (id: string) => 'card:' + id;
export const logKey = (id: string) => 'log:' + id;
export const LIMITS = 'limits';

const text = (value: unknown) => typeof value === 'string';
const count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
const bytes = (value: unknown): value is Uint8Array => value instanceof Uint8Array;
const list = (check: (row: any) => boolean) => (value: unknown) => Array.isArray(value) && value.every(check);
export const works = (read: () => void) => { try { read(); return true; } catch { return false; } };

type Check = [shown: string, check: (value: unknown) => boolean, instead?: unknown];
const needed: Partial<Record<keyof RzwebContext, Check>> = {
  name: ['name', text, 'Damaged project'], artifactHash: ['program', text, ''], fileSize: ['size', count, 0],
  currentRevisionId: ['last saved state', value => value === null || text(value), null], updatedAt: ['date', count, 0],
  analysisDepth: ['depth', count, 0],
};
const optional: Partial<Record<keyof RzwebContext, Check>> = {
  target: ['processor and mapping', value => works(() => validateTarget(value as NonNullable<RzwebContext['target']>))], loadBase: ['base', text], ending: ['file type', text],
  notes: ['notes', text], tags: ['tags', list(text)], searches: ['searches', list(row => text(row?.name) && !!row.query)],
  bookmarks: ['bookmarks', list(row => text(row?.name) && address64(row.address) !== null)], seek: ['place', text], jobDetail: ['state', text], editedFrom: ['origin', text],
  origin: ['origin', (value: any) => text(value?.name) && text(value.kind)], files: ['attached files', list(row => text(row?.sha256) && text(row.path) && count(row.size))],
};

// a damaged record marks its project without affecting others.
export function soundContext<Row extends RzwebContext | undefined>(row: Row): Row {
  if (!row) return row;
  const wrong = [
    ...Object.entries(needed).filter(([key, [, check]]) => !check(row[key as keyof RzwebContext])),
    ...Object.entries(optional).filter(([key, [, check]]) => row[key as keyof RzwebContext] !== undefined && !check(row[key as keyof RzwebContext])),
  ];
  if (!wrong.length) return row;
  return {
    ...row, ...Object.fromEntries(wrong.map(([key, [, , instead]]) => [key, instead])), job: 'failed',
    jobDetail: `The browser's record of this project is damaged, this is lost: ${[...new Set(wrong.map(([, [shown]]) => shown))].join(', ')}.`,
  };
}

export function requireSound({ contextId, rzdb, editHistory, image }: Pick<ContextRevision, 'contextId' | 'rzdb' | 'editHistory'> & { image?: StoredImage }) {
  const edits = editHistory == null || count(editHistory.index) && list(edit => bytes(edit?.before) && bytes(edit.after))(editHistory.edits);
  const changes = image == null || bytes(image) || bytes(image.bytes) && image.pages instanceof Uint32Array
    && (image.format !== 'pages-v2' || image.blocks instanceof Uint32Array && count(image.size) && count(image.kept));
  if (!text(contextId) || !bytes(rzdb) || !edits || !changes)
    throw new Error('This saved state is damaged. Open an earlier one from the history of the project.');
}

export const isCard = ({ opened, format, kinds, levels, functions, edits }: any) =>
  [opened, functions, edits ?? undefined].every(value => value === undefined || count(value)) && [kinds, levels].every(value => value === undefined || bytes(value))
  && (format === undefined || list(text)(format));

export const isFileUse = (row: { hash?: unknown; size?: unknown } | null) => text(row?.hash) && count(row?.size);
