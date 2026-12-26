// what a failed tool call answers. the code is for programs, the message for people.
export const errorCodes = [
  'busy', 'cancelled', 'checkpoint-failed', 'command-failed', 'conflict', 'damaged-project', 'edit-failed', 'export-failed', 'failed', 'file-exists',
  'file-unavailable', 'import-failed', 'invalid-annotation', 'invalid-argument', 'invalid-base', 'invalid-bundle', 'invalid-comparison',
  'invalid-debug-file',
  'invalid-name', 'invalid-pack', 'invalid-path', 'invalid-pattern', 'invalid-project', 'library-locked', 'name-mismatch', 'no-runtime', 'not-found',
  'not-permitted', 'open-failed', 'over-limit', 'park-failed', 'restore-failed', 'runtime-mismatch', 'storage-full', 'too-large', 'type-in-use',
  'unavailable', 'unsupported',
] as const;
export type ErrorCode = typeof errorCodes[number];

export class ToolError extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly detail?: unknown) {
    super(message);
  }
}

// for a file that is written again, or removed, when it is damaged.
export const nullIfDamaged = (error: unknown) => {
  if (error instanceof ToolError && error.code === 'damaged-project') return null;
  throw error;
};

// a file that was picked or opened as a blob only answers as long as it stays the same.
const unreadable = (error: unknown) => ['NotReadableError', 'NotFoundError'].includes((error as Error | null)?.name ?? '');

export function reasonOf(error: unknown) {
  if (unreadable(error)) return 'The file was changed, moved or deleted while it was read. Open it again.';
  return error instanceof Error ? error.message : String(error);
}

// the code of an error that was thrown, also of one that node reports for a file.
export function codeOf(error: unknown): ErrorCode {
  if (error instanceof ToolError) return error.code;
  if (unreadable(error)) return 'file-unavailable';
  const system = (error as { code?: unknown } | null)?.code;
  if (system === 'ENOSPC' || system === 'EDQUOT') return 'storage-full';
  return typeof system === 'string' && /^E[A-Z]+$/.test(system) ? 'file-unavailable' : 'failed';
}
