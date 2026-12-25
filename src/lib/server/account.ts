import { ask, askJson, checkSize } from './client';

export interface ServerFile {
  name: string;
  size: number;
  changed: string;
}

export interface AccountState {
  used: number;
  limit: number;
  file_limit: number;
  // missing until the first file is there.
  kept_until?: string;
}

// without use of the account. the server's own default.
export const keptDays = 14;

const place = (name: string) => '/files/' + encodeURIComponent(name);

export const serverFiles = (key: string, signal?: AbortSignal) =>
  askJson<AccountState & { files: ServerFile[]; damaged: string[] }>('/files', { key, signal });

export async function sendFile(key: string, name: string, data: Blob, signal?: AbortSignal) {
  const { file_limit: limit } = await serverFiles(key, signal);
  checkSize(data.size, limit / 2 ** 20, 'This file');
  return askJson<{ name: string; size: number }>(place(name), { key, signal, method: 'PUT', body: data });
}

export const deleteFile = async (key: string, name: string) => { await ask(place(name), { key, method: 'DELETE' }); };

// the files, the projects, the apps that are signed in and the account itself.
export const deleteAccount = async (key: string) => { await ask('/account', { key, method: 'DELETE' }); };
