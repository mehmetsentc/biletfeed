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
}

export interface PaymentRefundResult {
  ok: boolean;
  providerRefundId?: string;
  error?: string;
  /**
   * İstek sağlayıcıya gönderildi ama sonucu bilinmiyor (ağ hatası/zaman aşımı,
   * çözümlenemeyen yanıt). Para geçmiş olabilir: bilet sahiplenmesi bırakılmaz,
   * banka iadesine düşülmez, yeniden gönderilmez.
   */
  uncertain?: boolean;
  /**
   * Güvenlik kontrolü reddetti (ödeme kimliği/tutar/para birimi uyuşmazlığı vb.).
   * İstek gönderilmedi; banka iadesine otomatik düşülmez, manuel inceleme gerekir.
   */
  blockFallback?: boolean;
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
}

export class PaymentNotConfiguredError extends Error {
  constructor(provider: PaymentProviderName) {
    super(
      `${provider} ödeme sağlayıcısı henüz yapılandırılmadı. API anahtarlarını .env dosyasına ekleyin.`
    );
    this.name = 'PaymentNotConfiguredError';
  }
}
