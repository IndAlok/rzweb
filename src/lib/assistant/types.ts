export type ProviderId = 'anthropic' | 'openai' | 'openrouter' | 'gemini' | 'ollama' | 'lmstudio' | 'llamacpp' | 'vllm' | 'other';

export interface Model {
  id: string;
  name: string;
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
  native?: { from: string; parts: any[] };
}

export type Turn = { role: 'user'; text: string } | Reply | { role: 'results'; results: ToolResult[] };

// system and tools stay fixed: providers cache them and bind thinking to them.
export interface Conversation {
  id: string;
  system: string;
  tools: ToolSpec[];
  turns: Turn[];
}

export interface Usage {
  input: number;
  cached: number;
  output: number;
  cost?: number;
}

export interface Answer {
  reply: Reply;
  end: 'done' | 'tools' | 'length' | 'long' | 'refused';
  refusal?: { security: boolean; text: string };
  usage?: Usage;
  // earlier thinking was rejected. use withoutThinking for earlier turns.
  forgotThinking?: boolean;
}

export type Piece = { text: string } | { thinking: true } | { call: string };
export type Show = (piece: Piece) => void;

export interface Reader {
  take(event: any, show: Show): void;
  end(): Answer | null;
}

export interface Dialect {
  path: string;
  headers(setup: Setup): Record<string, string>;
  body(setup: Setup, conversation: Conversation): Record<string, unknown>;
  reader(setup: Setup): Reader;
}
