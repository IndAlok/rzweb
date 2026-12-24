import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { OutputTooLarge } from './command.js';
import { codeOf, ToolError, type ErrorCode } from './toolError.js';

// stdio clients close the connection on a line of 10 mib.
export const replyLimit = 8 * 1024 * 1024;
export const lineSize = (text: string) => Buffer.byteLength(JSON.stringify(text));

export function jsonResult(value: unknown): CallToolResult {
  const text = JSON.stringify(value, null, 2);
  if (lineSize(text) > replyLimit) {
    return errorResult('too-large', 'This reply is too large to send. Ask for fewer rows, or read it by page with search_records.');
  }
  return { content: [{ type: 'text', text }] };
}

export function errorResult(code: ErrorCode, message: string, detail?: unknown): CallToolResult {
  return { ...jsonResult({ code, message, detail }), isError: true };
}

export function failure(error: unknown) {
  if (error instanceof OutputTooLarge) {
    return errorResult('too-large', 'Rizin\'s report is too large to read. Use describe_location for one address or search_file for text.', error.message);
  }
  return errorResult(codeOf(error), error instanceof Error ? error.message : String(error), error instanceof ToolError ? error.detail : undefined);
}
