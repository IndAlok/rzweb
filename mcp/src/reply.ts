import { OutputTooLarge } from './command.js';
import { codeOf, reasonOf, ToolError, type ErrorCode } from './toolError.js';

// a type, not an interface, so it fits the mcp sdk's open type.
export type ToolAnswer = { content: { type: 'text'; text: string }[]; isError?: boolean };

// stdio clients close the connection on a 10 mib line.
export const replyLimit = 8 * 1024 * 1024;
export const textSize = (text: string) => new TextEncoder().encode(text).length;
export const lineSize = (text: string) => textSize(JSON.stringify(text));

export function jsonResult(value: unknown): ToolAnswer {
  const text = JSON.stringify(value, null, 2);
  if (lineSize(text) > replyLimit) {
    return errorResult('too-large', 'This reply is too large to send. Ask for fewer rows, or read it by page with search_records.');
  }
  return { content: [{ type: 'text', text }] };
}

export function errorResult(code: ErrorCode, message: string, detail?: unknown): ToolAnswer {
  return { ...jsonResult({ code, message, detail }), isError: true };
}

export function failure(error: unknown) {
  if (error instanceof OutputTooLarge) {
    return errorResult('too-large', 'Rizin\'s report is too large to read. Use describe_location for one address or search_file for text.', error.message);
  }
  return errorResult(codeOf(error), reasonOf(error), error instanceof ToolError ? error.detail : undefined);
}
