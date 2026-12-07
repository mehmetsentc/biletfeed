export type PaymentProviderName =
  | 'free'
  | 'mock'
  | 'iyzico'
  | 'paytr'
  | 'stripe'
  | 'tosla';

export interface PaymentBuyer {
  id: string;
  email: string;
  name?: string;
  phone?: string;
}

export interface PaymentLineItem {
  id: string;
  name: string;
  price: number;
  quantity: number;
}

export interface PaymentInitInput {
  orderId: string;
  amount: number;
  currency: 'TRY';
  buyer: PaymentBuyer;
  items: PaymentLineItem[];
  eventTitle: string;
  successUrl: string;
  failureUrl: string;
  callbackUrl: string;
}

export interface PaymentInitResult {
  provider: PaymentProviderName;
  sessionId: string;
  /** Ödeme sayfası URL — kart bilgisi bizde toplanmaz */
  checkoutUrl: string;
  /** İyzico Checkout Form gömülü HTML (opsiyonel) */
  checkoutFormContent?: string;
  /** Tosla ortak ödeme sayfası — yedek */
  hostedFallbackUrl?: string;
  processCardFormUrl?: string;
}

export interface PaymentCallbackPayload {
  provider: PaymentProviderName;
  orderId: string;
  providerPaymentId: string;
  sessionId?: string;
  status: 'paid' | 'failed' | 'cancelled';
  raw?: unknown;
}

export interface PaymentVerifyResult {
  valid: boolean;
  orderId: string;
  providerPaymentId: string;
  status: 'paid' | 'failed' | 'cancelled';
  /** Provider doğrulamasından gelen tutar (callback'te siparişle karşılaştırılır) */
  amount?: number;
  currency?: string;
}

export interface PaymentRefundInput {
  orderId: string;
  paymentId: string;
  amount: number;
  currency?: 'TRY';
  reason?: string;
  /** İade defteri satırı (payment_refunds.id) — PSP'ye conversationId olarak gider */
  refundId?: string;
}

/**
 * GÖREV 02 — İade sonucu sınıflandırması:
 *  - succeeded: PSP açıkça başarılı yanıt verdi
 *  - failed:    PSP açıkça reddetti VEYA istek hiç gönderilmedi (para hareketi yok)
 *  - unknown:   istek gönderildi ama sonuç bilinmiyor (timeout, ağ hatası,
 *               çözümlenemeyen yanıt). Otomatik yeniden GÖNDERİLMEZ.
 * `outcome` verilmezse ok=true → succeeded, ok=false → failed sayılır (eski sağlayıcılar).
 */
export type PaymentRefundOutcome = 'succeeded' | 'failed' | 'unknown';

export interface PaymentRefundResult {
  ok: boolean;
  providerRefundId?: string;
  error?: string;
  outcome?: PaymentRefundOutcome;
  errorCode?: string;
  /** Hassas veri içermeyen PSP yanıt özeti (denetim için) */
  raw?: Record<string, unknown>;
}

export interface PaymentProvider {
  readonly name: PaymentProviderName;
  isConfigured(): boolean;
  createCheckoutSession(input: PaymentInitInput): Promise<PaymentInitResult>;
  verifyCallback(
    request: Request,
    payload?: unknown
  ): Promise<PaymentVerifyResult>;
  /** Opsiyonel — PSP iade API'si */
  refundPayment?(input: PaymentRefundInput): Promise<PaymentRefundResult>;
  /**
   * Opsiyonel — GÖREV 02 mutabakatı: bekleyen siparişin PSP tarafındaki gerçek
   * ödeme durumu (callback kaybolduysa). null → sorgulanamadı.
   */
  retrieveCheckoutStatus?(order: {
    id: string;
    paymentSessionId: string | null;
  }): Promise<PaymentVerifyResult | null>;
}

export class PaymentNotConfiguredError extends Error {
  constructor(provider: PaymentProviderName) {
    super(
      `${provider} ödeme sağlayıcısı henüz yapılandırılmadı. API anahtarlarını .env dosyasına ekleyin.`
    );
    this.name = 'PaymentNotConfiguredError';
  }
}
