// the page uses this file too.
import type { ToolAnswer } from './reply.js';

export const linkVersion = 1;
// the tools already refuse answers above this.
export const messageLimit = 32 * 1024 * 1024;

export interface LinkedTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
}

export interface LinkClient {
  name: string;
  version?: string;
}

export type FromTab =
  | { hello: { version: number; tools: LinkedTool[] } }
  | { id: number; answer: ToolAnswer }
  | { id: number; asks: true }
  | { bye: string };

export type ToTab =
  | { hello: { version: number; client: LinkClient } }
  | { id: number; call: { name: string; args: Record<string, unknown> } }
  | { cancel: number }
  | { bye: string };

export interface Wire {
  send(text: string): void;
  close(): void;
  onmessage: (text: string) => void;
  // once, for any end that close did not ask for.
  onclose: (reason: string) => void;
}

export type Invite = { way: 'near'; port: number; secret: string } | { way: 'far'; pair: string; secret: string };

export const mark = '#link=';
const near = /^near\.(\d{1,5})\.([\w-]{43})$/;
const far = /^far\.([\w-]{22})\.([\w-]{43})$/;

export const linkTo = (page: string, invite: Invite) =>
  page + mark + [invite.way, invite.way === 'near' ? invite.port : invite.pair, invite.secret].join('.');

// both sides prove they have the secret without sending it: another program can take a dead client's port.
export async function proofOf(side: 'tab' | 'client', port: number, secret: string, nonce: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode([side, port, nonce, secret].join(' ')));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function readLink(text: string): Invite | null {
  const at = text.indexOf(mark);
  if (at === -1) return null;
  const rest = text.slice(at + mark.length).trim();
  const [, port, secret] = near.exec(rest) ?? [];
  if (secret && Number(port) > 0 && Number(port) < 65536) return { way: 'near', port: Number(port), secret };
  const [, pair, key] = far.exec(rest) ?? [];
  return key ? { way: 'far', pair, secret: key } : null;
}

// a tab has one project, so its tools do not ask which.
export function linkedTool({ name, description, inputSchema, annotations }: LinkedTool): LinkedTool {
  const { context_id: _, ...properties } = (inputSchema.properties ?? {}) as Record<string, unknown>;
  const required = (inputSchema.required as string[] | undefined)?.filter(property => property !== 'context_id');
  const { required: __, ...schema } = inputSchema;
  return { name, description, annotations, inputSchema: { ...schema, properties, ...required?.length ? { required } : {} } };
}
