import type { AiChatMessage, AiChatOptions, AiProviderId, AiProviderResponse } from '@/lib/ai/types';
import { getProviderConfig } from '@/lib/ai/config';
import { geminiChat } from '@/lib/ai/providers/gemini';
import { openAiCompatibleChatWithUsage } from '@/lib/ai/providers/openai-compatible';

export async function chatWithProvider(
  providerId: AiProviderId,
  messages: AiChatMessage[],
  options?: AiChatOptions
): Promise<AiProviderResponse> {
  const provider = getProviderConfig(providerId);

  if (providerId === 'gemini') {
    return geminiChat(provider, messages, options);
  }

  return openAiCompatibleChatWithUsage(provider, messages, options);
}
