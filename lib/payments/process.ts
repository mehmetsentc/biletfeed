import { getPaymentProvider } from '@/lib/payments/provider';
import { assertPaidCheckoutEnabled } from '@/lib/payments/sales-lock';
import type {
  PaymentInitInput,
  PaymentInitResult,
  PaymentProviderName,
  PaymentVerifyResult
} from '@/lib/payments/types';

export type { PaymentInitInput, PaymentInitResult, PaymentVerifyResult };

export async function startPaymentCheckout(
  input: PaymentInitInput,
  providerName?: PaymentProviderName
): Promise<PaymentInitResult> {
  const provider = getPaymentProvider(providerName);
  // İkinci savunma hattı: yeni bir ödeme başlatma yolu eklense de kilit geçerli kalır.
  assertPaidCheckoutEnabled(provider.name);
  if (!provider.isConfigured()) {
    throw new Error(
      `${provider.name} ödeme sağlayıcısı yapılandırılmamış. Ortam değişkenlerini kontrol edin.`
    );
  }
  return provider.createCheckoutSession(input);
}

export async function verifyPaymentCallback(
  providerName: PaymentProviderName,
  request: Request
): Promise<PaymentVerifyResult> {
  const provider = getPaymentProvider(providerName);
  return provider.verifyCallback(request);
}
