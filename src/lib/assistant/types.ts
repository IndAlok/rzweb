export type ProviderId = 'anthropic' | 'openai' | 'openrouter' | 'gemini' | 'ollama' | 'lmstudio' | 'llamacpp' | 'vllm' | 'other';

export interface Model {
  id: string;
  name: string;
  // tokens. missing when the server does not tell.
  context?: number;
  largestAnswer?: number;
  tools?: boolean;
}

export interface Setup {
  provider: ProviderId;
  address: string;
  key: string;
  workspace?: string;
  model: Model;
}

export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  // as the model wrote it. args is missing when that is no json object.
  text: string;
  args?: Record<string, unknown>;
}

export interface ToolResult {
  id: string;
  name: string;
  text: string;
  failed?: boolean;
}

export interface Reply {
  role: 'assistant';
  text: string;
  calls: ToolCall[];
  // the answer as the provider sent it, thinking included. it goes back only to where it came from.
  native?: { from: string; parts: any[] };
}

export type Turn = { role: 'user'; text: string } | Reply | { role: 'results'; results: ToolResult[] };

// system and tools stay as they are for the whole conversation: providers cache them and bind thinking to them.
export interface Conversation {
  id: string;
  system: string;
  tools: ToolSpec[];
  turns: Turn[];
}

export interface Usage {
  // all tokens that were read, cached is the part of them that was read before.
  input: number;
  cached: number;
  output: number;
  // us dollars, only from openrouter.
  cost?: number;
}

export interface Answer {
  reply: Reply;
  // length: the answer reached its limit. long: the conversation fills the context.
  end: 'done' | 'tools' | 'length' | 'long' | 'refused';
  refusal?: { security: boolean; text: string };
  usage?: Usage;
  // the provider did not take its earlier thinking back. use withoutThinking for the turns before this one.
  forgotThinking?: boolean;
}

export type Piece = { text: string } | { thinking: true } | { call: string };
export type Show = (piece: Piece) => void;

export interface Reader {
  take(event: any, show: Show): void;
  // null when the stream broke off.
  end(): Answer | null;
}

export interface Dialect {
  path: string;
  headers(setup: Setup): Record<string, string>;
  body(setup: Setup, conversation: Conversation): Record<string, unknown>;
  reader(setup: Setup): Reader;
}
