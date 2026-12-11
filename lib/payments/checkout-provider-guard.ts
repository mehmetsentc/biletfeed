import { assertProductionPaymentConfig, getPaymentProviderName } from '@/lib/payments/config';
import { getPaymentProvider } from '@/lib/payments/provider';
import type { PaymentProviderName } from '@/lib/payments/types';
import { assertPaymentCallAllowed, getDeploymentEnv } from '@/lib/runtime/deployment-env';

/**
 * Ödeme sağlayıcısı yapılandırması — sipariş/koltuk/fatura yazımından ÖNCE (R13).
 *
 * Neden: `provider.isConfigured()` daha önce sipariş ve koltuk tutma
 * oluşturulduktan sonra çalışıyordu; yanlış yapılandırmada yetim bekleyen
 * sipariş ve koltuk kilidi kalıyordu.
 *
 * Kurallar (yeni ücretli ödeme):
 * - Yeni ücretli ödemeyi yalnız iyzico başlatabilir. Tosla (pasif yedek),
 *   PayTR ve Stripe (uygulanmamış) reddedilir. Tosla'nın geçmiş siparişleri
 *   için callback ve kart sayfası etkilenmez.
 * - mock/free yalnız production dışı (NODE_ENV ve VERCEL_ENV production değil);
 *   production benzeri ortamda `assertProductionPaymentConfig` reddeder.
 * - iyzico anahtarları tanımlı olmalı; production dışında sandbox adresi ve
 *   `sandbox-` önekli anahtar zorunlu (`assertPaymentCallAllowed`).
 */
export const PAYMENT_UNAVAILABLE_MESSAGE =
  'Online ödeme şu anda kullanılamıyor. Lütfen daha sonra tekrar deneyin.';

/** Müşteriye genel mesaj; `reason` yalnız sunucu kaydı içindir. */
export class PaymentProviderUnavailableError extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(PAYMENT_UNAVAILABLE_MESSAGE);
    this.name = 'PaymentProviderUnavailableError';
    this.reason = reason;
  }
}

type Env = Record<string, string | undefined>;

function isProductionLike(env: Env): boolean {
  const deployment = getDeploymentEnv(env);
  return env.NODE_ENV === 'production' || deployment === 'production' || deployment === 'preview';
}

/** Yeni ücretli ödeme hangi sağlayıcılarla başlatılabilir? */
export function isCheckoutProviderAllowed(provider: PaymentProviderName, env: Env = process.env): boolean {
  if (provider === 'iyzico') return true;
  if (provider === 'mock' || provider === 'free') return !isProductionLike(env);
  return false;
}

function fail(reason: string): never {
  console.warn('[payment-config] ücretli ödeme başlatılamadı:', reason);
  throw new PaymentProviderUnavailableError(reason);
}

export function assertCheckoutProviderReady(
  provider: PaymentProviderName = getPaymentProviderName(),
  env: Env = process.env
): void {
  try {
    assertProductionPaymentConfig(env);
  } catch (err) {
    fail(err instanceof Error ? err.message : 'production ödeme yapılandırması geçersiz');
  }
  if (!isCheckoutProviderAllowed(provider, env)) {
    fail(`${provider} sağlayıcısı yeni ücretli ödeme için kapalı (${getDeploymentEnv(env)})`);
  }
  if (provider === 'mock' || provider === 'free') return;

  if (!getPaymentProvider(provider).isConfigured()) {
    fail(`${provider} anahtarları tanımlı değil`);
  }
  try {
    const endpoint = (env.IYZICO_BASE_URL?.trim() || 'https://api.iyzipay.com').replace(/\/$/, '');
    assertPaymentCallAllowed(provider, endpoint, env);
  } catch (err) {
    fail(err instanceof Error ? err.message : `${provider} bu ortamda kullanılamaz`);
  }
}
