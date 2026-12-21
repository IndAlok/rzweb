import { ask, askJson, checkSize } from './client';

export interface ServerFile {
  name: string;
  size: number;
  changed: number;
}

export interface AccountState {
  used: number;
  limit: number;
  file_limit: number;
  kept_until?: string;
}

export const keptDays = 14;

const place = (name: string) => '/files/' + encodeURIComponent(name);

export const serverFiles = (key: string, signal?: AbortSignal) =>
  askJson<AccountState & { files: ServerFile[]; damaged: number }>('/files', { key, signal });

export async function sendFile(key: string, name: string, data: Blob, signal?: AbortSignal) {
  const { file_limit: limit } = await serverFiles(key, signal);
  checkSize(data.size, limit / 2 ** 20, 'This file');
  return askJson<{ name: string; size: number }>(place(name), { key, signal, method: 'PUT', body: data });
}

export const deleteFile = async (key: string, name: string) => { await ask(place(name), { key, method: 'DELETE' }); };

export const deleteAccount = async (key: string) => { await ask('/account', { key, method: 'DELETE' }); };
