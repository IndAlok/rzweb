import { Input } from '../../../mcp/src/containers/bytes';
import { inflate } from '../../../mcp/src/containers/inflate';
import { projectLimit } from '../../../mcp/src/projectBundle';
import { previewProject } from '../../../mcp/src/projectExtras';
import type { RizinInstance } from '../rizin/RizinInstance';
import { ask, askJson, checkSize, ServerError, serverState } from './client';

export const shareDays = [1, 7, 30] as const;

// what a link needs to be deleted again.
export interface MadeLink {
  id: string;
  remove: string;
  name: string;
  until: string;
}

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
const bytesOf = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

async function aes(secret: Uint8Array<ArrayBuffer>, use: KeyUsage) {
  if (!('importKey' in crypto.subtle)) throw new ServerError('Shared projects are encrypted in the browser, which only a page with https can do.', 'unavailable');
  return crypto.subtle.importKey('raw', secret, 'AES-GCM', false, [use]);
}
const ivSize = 12;

// one byte that tells whether it is packed, the iv, and the encrypted project.
export async function sealShared(project: Blob, secret: Uint8Array<ArrayBuffer>): Promise<Blob> {
  const packs = typeof CompressionStream === 'function';
  const plain = packs ? new Response(project.stream().pipeThrough(new CompressionStream('deflate-raw'))) : project;
  const head = Uint8Array.of(packs ? 1 : 0);
  const iv = crypto.getRandomValues(new Uint8Array(ivSize));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: head }, await aes(secret, 'encrypt'), await plain.arrayBuffer());
  return new Blob([head, iv, data]);
}

export async function openShared(data: Uint8Array<ArrayBuffer>, secret: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const [head, iv, body] = [data.slice(0, 1), data.slice(1, 1 + ivSize), data.subarray(1 + ivSize)];
  let plain: Uint8Array<ArrayBuffer>;
  try {
    plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: head }, await aes(secret, 'decrypt'), body));
  } catch (error) {
    if (error instanceof ServerError) throw error;
    throw new ServerError('This link does not open its project. Copy the whole link again, up to its last letter.', 'invalid-project');
  }
  if (!head[0]) return plain;
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (const chunk of inflate(new Input({ size: plain.length, data: plain, read: (at, target) => target.set(plain.subarray(at, at + target.length)) }))) {
    if (!chunk) continue;
    if ((size += chunk.length) > projectLimit) throw new ServerError('The project behind this link is too large to open.', 'too-large');
    parts.push(chunk.slice());
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

// the key stands behind the #, which no browser sends to a server.
export async function shareProject(
  instance: Pick<RizinInstance, 'exportProject'>, name: string, days: typeof shareDays[number], page: string, signal: AbortSignal,
): Promise<{ link: string; made: MadeLink }> {
  const { link_limit_mb: limit } = await serverState(signal);
  const project = await instance.exportProject('without-file');
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const body = await sealShared(new Blob([project as BlobPart]), secret);
  checkSize(body.size, limit, 'This project');
  const { id, remove, until } = await askJson<Omit<MadeLink, 'name'>>('/links?days=' + days, { method: 'POST', body, signal });
  return { link: `${page}#share=${id}.${base64url(secret)}`, made: { id, remove, name, until } };
}

export async function endLink({ id, remove }: Pick<MadeLink, 'id' | 'remove'>) {
  try {
    await ask('/links/' + id, { method: 'DELETE', key: remove });
  } catch (error) {
    // it has ended already.
    if (!(error instanceof ServerError) || error.code !== 'not-found') throw error;
  }
}

// null for an address that is no such link.
export function readShareLink(hash: string) {
  if (!hash.startsWith('#share=')) return null;
  const [, id, secret] = /^#share=([\w-]{22})\.([\w-]{43})$/.exec(hash) ?? [];
  return id ? { id, secret: bytesOf(secret) } : { id: undefined };
}

export async function fetchShared({ id, secret }: { id?: string; secret?: Uint8Array<ArrayBuffer> }, signal?: AbortSignal) {
  if (!id || !secret) throw new ServerError('This link is not complete. Copy the whole link again, up to its last letter.', 'invalid-argument');
  const response = await ask('/links/' + id, { signal });
  const until = new Date(response.headers.get('expires') ?? NaN);
  const data = await openShared(new Uint8Array(await response.arrayBuffer()), secret);
  return { ...await previewProject(data), until, data };
}

export type SharedProject = Awaited<ReturnType<typeof fetchShared>>;
