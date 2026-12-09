export type AiProviderId = 'deepseek' | 'gemini' | 'openai';

export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AiChatOptions {
  jsonMode?: boolean;
  temperature?: number;
  maxTokens?: number;
}

export interface AiProviderConfig {
  id: AiProviderId;
  apiKey: string;
  model: string;
  enabled: boolean;
}

/** Sağlayıcının bildirdiği token kullanımı (bildirmezse null). */
export interface AiUsage {
  inputTokens: number | null;
  outputTokens: number | null;
}

export interface AiProviderResponse {
  content: string;
  usage: AiUsage;
}

export interface AiChatResult {
  content: string;
  provider: AiProviderId;
  model: string;
  usage?: AiUsage;
}
