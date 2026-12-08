import {
  getProviderConfig,
  isProviderReady,
  resolveFallbackProvider,
  resolvePrimaryProvider
} from '@/lib/ai/config';
import { chatWithProvider } from '@/lib/ai/providers';
import type { AiChatMessage, AiChatOptions, AiChatResult, AiProviderId } from '@/lib/ai/types';
import { assertAiBudget, recordAiCall, type AiUsageScope } from '@/lib/ai/usage';

export async function aiChat(
  messages: AiChatMessage[],
  options?: AiChatOptions & {
    provider?: AiProviderId;
    allowFallback?: boolean;
    /**
     * Verilirse çağrı bu kapsamın bütçesine tabidir: bütçe doluysa çağrı
     * yapılmadan AiBudgetExceededError fırlatılır; token/maliyet deftere yazılır.
     */
    usageScope?: AiUsageScope;
  }
): Promise<AiChatResult> {
  const primary = options?.provider ?? resolvePrimaryProvider();
  const allowFallback = options?.allowFallback ?? true;
  const providers: AiProviderId[] = [primary];
  const scope = options?.usageScope;
  const promptChars = messages.reduce((sum, m) => sum + m.content.length, 0);

  if (allowFallback) {
    const fallback = resolveFallbackProvider(primary);
    if (fallback) providers.push(fallback);
  }

  let lastError: Error | null = null;

  for (const providerId of providers) {
    if (!isProviderReady(providerId)) continue;

    const provider = getProviderConfig(providerId);
    if (scope) await assertAiBudget(scope);
    try {
      const response = await chatWithProvider(providerId, messages, options);
      if (scope) {
        await recordAiCall({
          scope,
          model: provider.model,
          usage: response.usage,
          promptChars,
          maxTokens: options?.maxTokens
        });
      }
      return {
        content: response.content,
        provider: providerId,
        model: provider.model,
        usage: response.usage
      };
    } catch (error) {
      if (scope) {
        await recordAiCall({ scope, model: provider.model, usage: null, promptChars, failed: true });
      }
      lastError = error instanceof Error ? error : new Error(String(error));
    }
  }

  throw lastError || new Error('Kullanılabilir AI sağlayıcısı yok');
}
