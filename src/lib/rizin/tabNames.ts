import { address64 } from '../../../mcp/src/location';
import { placeText } from './projectInfo';
import type { LoadedFile } from '@/stores/fileStore';

type File = Pick<LoadedFile, 'id' | 'name' | 'target' | 'loadBase' | 'options' | 'artifactHash'>;

const baseOf = ({ target, loadBase }: File) => target ? address64(target.base)! : loadBase ?? 'own base';
const hashOf = ({ artifactHash = '' }: File) => artifactHash.slice(0, 8);

// what tells open files with the same name apart: the base, else the content. equal ones have their number only.
export function sameNames(files: File[]) {
  const labels = new Map<string, string>();
  for (const file of files) {
    const group = files.filter(({ name }) => name === file.name);
    if (group.length < 2) continue;
    const alike = group.filter(other => baseOf(other) === baseOf(file));
    if (alike.length === 1) labels.set(file.id, baseOf(file));
    else if (!alike.some(other => other !== file && hashOf(other) === hashOf(file))) labels.set(file.id, hashOf(file));
  }
  return labels;
}

export const tabPlace = (file: File) => placeText(file) ?? 'Opened as detected';

export const tabTitle = (file: File, name = file.name) =>
  [name, file.artifactHash && 'SHA-256 ' + file.artifactHash, tabPlace(file)].filter(Boolean).join('\n');
