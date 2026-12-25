import * as z from 'zod';
import type { ToolAnswer } from './reply.js';
import type { Tool } from './tools.js';

// what the mcp sdk does around a tool, for a place that has no mcp connection.
export const describeTool = (name: string, { description, inputSchema, annotations, effect }: Tool) => (
  { name, description, annotations, effect, inputSchema: z.toJSONSchema(inputSchema, { target: 'draft-7', io: 'input' }) as Record<string, unknown> });

export const refuseCall = (text: string): ToolAnswer => ({ content: [{ type: 'text', text: 'MCP error -32602: ' + text }], isError: true });

export function readArguments(name: string, { inputSchema }: Tool, args: Record<string, unknown>) {
  const { data, error } = inputSchema.safeParse(args);
  if (!error) return { data };
  const issues = error.issues.map(({ message, path }) => path.length ? `${message} at ${z.core.toDotPath(path)}` : message);
  return { refused: refuseCall(`Input validation error: Invalid arguments for tool ${name}: ${issues.join('\n')}`) };
}
