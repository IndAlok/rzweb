import type { ProviderId, Setup } from './types';

export interface Provider {
  name: string;
  address: string;
  key: 'needed' | 'optional';
  // a server on the computer of the person, or an address of their own.
  own?: { letIn(site: string): string; context?: string };
}

export const providers: Record<ProviderId, Provider> = {
  anthropic: { name: 'Anthropic', address: 'https://api.anthropic.com', key: 'needed' },
  openai: { name: 'OpenAI', address: 'https://api.openai.com/v1', key: 'needed' },
  openrouter: { name: 'OpenRouter', address: 'https://openrouter.ai/api/v1', key: 'needed' },
  gemini: { name: 'Google Gemini', address: 'https://generativelanguage.googleapis.com/v1beta/openai', key: 'needed' },
  ollama: { name: 'Ollama', address: 'http://localhost:11434/v1', key: 'optional', own: {
    letIn: site => `set OLLAMA_ORIGINS=${site} and restart Ollama`,
    context: 'Set OLLAMA_CONTEXT_LENGTH=64000 and restart Ollama.',
  } },
  lmstudio: { name: 'LM Studio', address: 'http://localhost:1234/v1', key: 'optional', own: {
    letIn: () => 'switch on "Enable CORS" in LM Studio under Developer, Server Settings',
    context: 'Load the model in LM Studio with a larger context length.',
  } },
  llamacpp: { name: 'llama.cpp', address: 'http://localhost:9931/v1', key: 'optional', own: {
    letIn: site => `start llama-server with --cors-origins ${site}`,
    context: 'Start llama-server with a larger --ctx-size.',
  } },
  vllm: { name: 'vLLM', address: 'http://localhost:8000/v1', key: 'optional', own: {
    letIn: site => `start vLLM with --allowed-origins '["${site}"]'`,
    context: 'Start vLLM with a larger --max-model-len.',
  } },
  other: { name: 'Another address', address: '', key: 'optional', own: {
    letIn: site => `the server has to allow requests from ${site} (CORS)`,
  } },
};

export function hostOf(address: string): string {
  try { return new URL(address).host; } catch { return address; }
}

export const called = ({ provider, address }: Pick<Setup, 'provider' | 'address'>) => provider === 'other' ? hostOf(address) : providers[provider].name;

const loopback = /^(localhost|.+\.localhost|127(\.\d+){3}|\[::1\])$/;
export const isLoopback = (address: string) => {
  try { return loopback.test(new URL(address).hostname); } catch { return false; }
};

const SMALL = 16_384;

export function smallContext({ provider, model }: Setup): string | null {
  if (!model.context || model.context >= SMALL) return null;
  return [`${model.name} has room for ${model.context.toLocaleString('en-US')} tokens only. A conversation with tools needs at least 16,000.`,
    providers[provider].own?.context ?? 'Choose a model with a larger context.'].join(' ');
}
