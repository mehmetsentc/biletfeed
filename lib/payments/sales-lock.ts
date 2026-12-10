import { getPaymentProviderName } from '@/lib/payments/config';
import type { PaymentProviderName } from '@/lib/payments/types';

/**
 * Ücretli satış kilidi (2026-12-11).
 *
 * Ticari kabul (iyzico, Paraşüt, G02/G03) tamamlanana kadar gerçek bir ödeme
 * sağlayıcısıyla ücretli ödeme BAŞLATILAMAZ. Açmak için production env'inde
 * `PAID_CHECKOUT_ENABLED=true` gerekir; tanımsız, boş veya başka her değer
 * kilidi kapalı tutar (fail-closed).
 *
 * Etkilemedikleri: ücretsiz / sıfır tutarlı siparişler, harici etkinlik
 * yönlendirmesi, mevcut biletlerin görüntülenmesi, PDF ve QR girişi, iade akışı
 * ve ödeme dönüşü (callback). Callback bilinçli olarak kilitlenmez: sağlayıcıda
 * tahsil edilmiş bir ödemeyi reddetmek parası alınmış ama biletsiz müşteri yaratır.
 *
 * Mock sağlayıcı kilit dışıdır: production'da zaten yasak (isMockPaymentAllowed),
 * yerel ve entegrasyon testleri ücretli akışı mock ile dener.
 */
export const PAID_CHECKOUT_DISABLED_MESSAGE =
  'Ücretli bilet satışı şu anda kapalı. Lütfen daha sonra tekrar deneyin.';

export class PaidCheckoutDisabledError extends Error {
  constructor() {
    super(PAID_CHECKOUT_DISABLED_MESSAGE);
    this.name = 'PaidCheckoutDisabledError';
  }
}

export function isPaidCheckoutEnabled(
  provider: PaymentProviderName = getPaymentProviderName()
): boolean {
  if (provider === 'mock') return true;
  return process.env.PAID_CHECKOUT_ENABLED?.trim() === 'true';
}

export function assertPaidCheckoutEnabled(provider?: PaymentProviderName): void {
  if (!isPaidCheckoutEnabled(provider)) {
    throw new PaidCheckoutDisabledError();
  }
}
