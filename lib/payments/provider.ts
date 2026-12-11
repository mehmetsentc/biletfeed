import { getIyzicoBaseUrl, getPaymentProviderName } from '@/lib/payments/config';
import { assertPaymentCallAllowed } from '@/lib/runtime/deployment-env';
import { iyzicoPaymentProvider } from '@/lib/payments/providers/iyzico';
import { mockPaymentProvider } from '@/lib/payments/providers/mock';
import { paytrPaymentProvider } from '@/lib/payments/providers/paytr';
import { stripePaymentProvider } from '@/lib/payments/providers/stripe';
import { toslaPaymentProvider } from '@/lib/payments/providers/tosla';
import type { PaymentProvider, PaymentProviderName } from '@/lib/payments/types';

const providers: Record<PaymentProviderName, PaymentProvider | undefined> = {
  free: mockPaymentProvider,
  mock: mockPaymentProvider,
  iyzico: iyzicoPaymentProvider,
  paytr: paytrPaymentProvider,
  stripe: stripePaymentProvider,
  tosla: toslaPaymentProvider,
};

function providerEndpoint(name: PaymentProviderName): string | undefined {
  if (name === 'iyzico') return getIyzicoBaseUrl();
  return undefined;
}

/**
 * Ortam koruması (GÖREV 01.2): canlı PSP çağrıları (oturum, callback
 * doğrulama, iade) yalnızca VERCEL_ENV=production'da. Preview/yerelde yalnızca
 * iyzico sandbox ve mock. Kontrol çağrı anında yapılır (fail-closed).
 */
function withEnvironmentGuard(provider: PaymentProvider): PaymentProvider {
  if (provider.name === 'mock' || provider.name === 'free') return provider;
  const guard = () => assertPaymentCallAllowed(provider.name, providerEndpoint(provider.name));
  return {
    name: provider.name,
    isConfigured: () => provider.isConfigured(),
    createCheckoutSession: async (input) => {
      guard();
      return provider.createCheckoutSession(input);
    },
    verifyCallback: async (request, payload) => {
      guard();
      return provider.verifyCallback(request, payload);
    },
    ...(provider.refundPayment
      ? {
          refundPayment: async (input: Parameters<NonNullable<PaymentProvider['refundPayment']>>[0]) => {
            guard();
            return provider.refundPayment!(input);
          }
        }
      : {}),
    ...(provider.retrieveCheckoutStatus
      ? {
          retrieveCheckoutStatus: async (
            order: Parameters<NonNullable<PaymentProvider['retrieveCheckoutStatus']>>[0]
          ) => {
            guard();
            return provider.retrieveCheckoutStatus!(order);
          }
        }
      : {})
  };
}

export function getPaymentProvider(
  name: PaymentProviderName = getPaymentProviderName()
): PaymentProvider {
  const provider = providers[name];
  if (!provider) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(`Ödeme sağlayıcısı yapılandırılmamış: ${name}`);
    }
    return mockPaymentProvider;
  }
  return withEnvironmentGuard(provider);
}
