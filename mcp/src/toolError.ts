// the code is for programs, the message for people.
export const errorCodes = [
  'busy', 'cancelled', 'checkpoint-failed', 'command-failed', 'conflict', 'damaged-project', 'edit-failed', 'export-failed', 'failed', 'file-exists',
  'file-unavailable', 'import-failed', 'invalid-annotation', 'invalid-argument', 'invalid-base', 'invalid-bundle', 'invalid-comparison',
  'invalid-debug-file',
  'invalid-name', 'invalid-pack', 'invalid-path', 'invalid-pattern', 'invalid-project', 'library-locked', 'name-mismatch', 'no-runtime', 'not-analyzed', 'not-found',
  'not-permitted', 'open-failed', 'over-limit', 'park-failed', 'restore-failed', 'runtime-mismatch', 'storage-full', 'too-large', 'type-in-use',
  'unavailable', 'unsupported',
] as const;
export type ErrorCode = typeof errorCodes[number];

export class ToolError extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly detail?: unknown) {
    super(message);
  }
}

// on a never analyzed file the tools say that instead, and keep the hint.
export class NoFunction extends ToolError {
  constructor(message: string, readonly hint = '') {
    super('not-found', message + hint);
  }
}

export const nullIfDamaged = (error: unknown) => {
  if (error instanceof ToolError && error.code === 'damaged-project') return null;
  throw error;
};

// firefox gives no reason when a plugin runs out of memory, only a c++ exception.
export const shortOfMemory = /an exception of c\+\+ was not caught|out of memory/i;
export const noMemory = 'Most likely no memory was left for it. Close other files, then try again.';
export const withoutFormat = 'The file is open without a format, so there is no program to read. Open it again without -n or -nn.';

// a picked file or blob is readable only while it stays unchanged.
const unreadable = (error: unknown) => ['NotReadableError', 'NotFoundError'].includes((error as Error | null)?.name ?? '');

export function reasonOf(error: unknown) {
  if (unreadable(error)) return 'The file was changed, moved or deleted while it was read. Open it again.';
  return error instanceof Error ? error.message : String(error);
}

export function codeOf(error: unknown): ErrorCode {
  if (error instanceof ToolError) return error.code;
  if (unreadable(error)) return 'file-unavailable';
  const system = (error as { code?: unknown } | null)?.code;
  if (system === 'ENOSPC' || system === 'EDQUOT') return 'storage-full';
  return typeof system === 'string' && /^E[A-Z]+$/.test(system) ? 'file-unavailable' : 'failed';
}
