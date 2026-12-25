import { address64 } from '../../../mcp/src/location';
import { placeText } from './library';
import type { LoadedFile } from '@/stores/fileStore';

type File = Pick<LoadedFile, 'id' | 'name' | 'target' | 'loadBase' | 'artifactHash'>;

const baseOf = ({ target, loadBase }: File) => target ? address64(target.base)! : loadBase ?? 'own base';
const hashOf = ({ artifactHash = '' }: File) => artifactHash.slice(0, 8);

// what tells open files with the same name apart: the base, else the content, else their order.
export function sameNames(files: File[]) {
  const labels = new Map<string, string>();
  for (const file of files) {
    const group = files.filter(({ name }) => name === file.name);
    if (group.length < 2) continue;
    const alike = group.filter(other => baseOf(other) === baseOf(file));
    const sameContent = alike.some(other => other !== file && hashOf(other) === hashOf(file));
    labels.set(file.id, alike.length === 1 ? baseOf(file) : sameContent ? '#' + (group.indexOf(file) + 1) : hashOf(file));
  }
  return labels;
}

export const tabTitle = (file: File) =>
  [file.name, file.artifactHash && 'SHA-256 ' + file.artifactHash, placeText(file) ?? 'Opened as detected'].filter(Boolean).join('\n');
