import type { RzwebContext } from '../context/types';
import { bandParts, paintBand, type BandParts } from '../band';
import { samplesOf } from '../bandSamples';
import { headWords } from '../firstBytes';
import { runInTurns, whenIdle } from '../idle';
import { savedCounts, saveCard, storedBytes, type ProjectCard } from './contextStore';
import { fileFormats } from '../../../mcp/src/formatList';

const COLUMNS = 32;
const HEAD = 65536;
const sizeOf = (bytes: Uint8Array | Blob) => bytes instanceof Uint8Array ? bytes.length : bytes.size;

// what the bytes alone say.
async function fileCard(bytes: Uint8Array | Blob, signal: AbortSignal): Promise<ProjectCard> {
  const head = bytes instanceof Uint8Array ? bytes.slice(0, HEAD).buffer : await bytes.slice(0, HEAD).arrayBuffer();
  const levels = await samplesOf(bytes, { from: 0, to: sizeOf(bytes) }, COLUMNS, signal);
  return { format: headWords(head) ?? undefined, levels: Uint8Array.from(levels, level => Math.round(level * 255)) };
}

// the same from the engine, for a file whose first bytes say little.
export function engineWords(info: unknown): string[] | undefined {
  const { overview, binaryInfo } = (info ?? {}) as { overview?: { core?: { format?: string } }; binaryInfo?: { arch?: string; bits?: number } };
  const [, name] = fileFormats.find(([id]) => id === overview?.core?.format) ?? [];
  const { arch = '', bits } = binaryInfo ?? {};
  return name && bits ? [name.split(' (')[0], name.toLowerCase().includes(arch) ? '' : arch, bits + '-bit'] : undefined;
}

// with what an analysis knows about the parts of the file.
export async function analyzedCard(
  bytes: Uint8Array | Blob, contents: Omit<Parameters<typeof bandParts>[0], 'imageSize'>, signal: AbortSignal,
): Promise<ProjectCard> {
  const size = sizeOf(bytes);
  const card = await fileCard(bytes, signal);
  const parts = await new Promise<BandParts>(done => signal.addEventListener('abort', runInTurns(bandParts({ ...contents, imageSize: size }), done, true)));
  return { ...card, kinds: paintBand(parts, 0, size, COLUMNS) };
}

const idle = () => new Promise<void>(resolve => whenIdle(resolve));

// describes the projects that no workbench has described yet, one after another.
export async function completeCards(
  projects: RzwebContext[], cards: Map<string, ProjectCard>, found: (id: string, card: ProjectCard) => void, signal: AbortSignal,
) {
  for (const { id, artifactHash, currentRevisionId } of projects) {
    const known = cards.get(id) ?? {};
    const uncounted = currentRevisionId && known.functions === undefined ? currentRevisionId : undefined;
    if (known.levels && !uncounted) continue;
    await idle();
    if (signal.aborted) return;
    try {
      const bytes = known.levels ? undefined : await storedBytes(artifactHash);
      const card = { ...bytes && await fileCard(bytes, signal), ...uncounted && await savedCounts(uncounted) };
      await saveCard(id, card);
      found(id, { ...known, ...card });
    } catch {
      // a library without it still opens the project.
      if (signal.aborted) return;
    }
  }
}
