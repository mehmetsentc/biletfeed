/**
 * GÖREV 02 — iyzico iade sonuç eşlemesi (succeeded / failed / unknown).
 * iyzipay ve prisma sahte; ağ çağrısı yapılmaz.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => ({
  retrieveItems: [] as unknown[],
  refundImpl: (_req: unknown, cb: (err: Error | null, res: unknown) => void) =>
    cb(null, { status: 'success' }),
  refundV2Impl: (_req: unknown, cb: (err: Error | null, res: unknown) => void) =>
    cb(null, { status: 'success' }),
  lastRefundRequest: null as Record<string, unknown> | null
}));

vi.mock('iyzipay', () => {
  class FakeIyzipay {
    static LOCALE = { TR: 'tr' };
    static CURRENCY = { TRY: 'TRY' };
    checkoutForm = {
      retrieve: (_r: unknown, cb: (e: Error | null, res: unknown) => void) =>
        // Gerçek SDK şekli (iyzipay test fixture): itemTransactions + paymentId
        cb(null, { status: 'success', paymentId: '12345', itemTransactions: sdk.retrieveItems })
    };
    refund = {
      create: (r: Record<string, unknown>, cb: (e: Error | null, res: unknown) => void) => {
        sdk.lastRefundRequest = r;
        sdk.refundImpl(r, cb);
      }
    };
    // Production hotfix (f2cd70f) korunur: iade öncesi sağlayıcı geçmiş sorgusu (temiz)
    reportingTransactionDetails = {
      retrieve: (_r: unknown, cb: (e: Error | null, res: unknown) => void) =>
        cb(null, {
          status: 'success',
          payments: [
            {
              paymentId: 12345,
              paymentStatus: 1,
              paymentRefundStatus: 'NOT_REFUNDED',
              cancels: [],
              itemTransactions: (sdk.retrieveItems as Array<Record<string, unknown>>).map((i) => ({
                paymentTransactionId: i.paymentTransactionId,
                refunds: []
              }))
            }
          ]
        })
    };
    refundV2 = {
      create: (r: Record<string, unknown>, cb: (e: Error | null, res: unknown) => void) => {
        sdk.lastRefundRequest = r;
        sdk.refundV2Impl(r, cb);
      }
    };
  }
  return { default: FakeIyzipay };
});

vi.mock('@/lib/db/prisma', () => ({
  prisma: {
    order: { findUnique: async () => ({ paymentSessionId: 'tok_1' }) }
  }
}));

vi.mock('@/lib/runtime/deployment-env', async (orig) => ({
  ...(await orig<typeof import('@/lib/runtime/deployment-env')>()),
  assertPaymentCallAllowed: () => undefined
}));

import { iyzicoPaymentProvider } from '@/lib/payments/providers/iyzico';

const input = { orderId: 'ord-1', paymentId: '12345', amount: 100, refundId: 'ref-1' };

describe('iyzico refundPayment sonuç eşlemesi', () => {
  beforeEach(() => {
    vi.stubEnv('IYZICO_API_KEY', 'test-key');
    vi.stubEnv('IYZICO_SECRET_KEY', 'test-secret');
    vi.stubEnv('IYZICO_REFUND_API', '');
    vi.stubEnv('IYZICO_V1_REFUND_ENABLED', 'true');
    sdk.retrieveItems = [{ paymentTransactionId: '999', itemId: 'tt-1', paidPrice: 100 }];
    sdk.refundImpl = (_r, cb) =>
      cb(null, { status: 'success', paymentId: '12345', paymentTransactionId: '999', price: 100, currency: 'TRY' });
    sdk.refundV2Impl = (_r, cb) => cb(null, { status: 'success', paymentId: '12345', price: 100, currency: 'TRY' });
    sdk.lastRefundRequest = null;
  });
  afterEach(() => vi.unstubAllEnvs());

  it('başarılı yanıt → succeeded; conversationId = refundId', async () => {
    const r = await iyzicoPaymentProvider.refundPayment!(input);
    expect(r.outcome).toBe('succeeded');
    expect(r.ok).toBe(true);
    expect(sdk.lastRefundRequest?.conversationId).toBe('ref-1');
    expect(sdk.lastRefundRequest?.paymentTransactionId).toBe('999');
    expect(sdk.lastRefundRequest?.price).toBe('100.00');
  });

  it('açık PSP reddi (failure + errorCode) → failed', async () => {
    sdk.refundImpl = (_r, cb) => cb(null, { status: 'failure', errorCode: '5093', errorMessage: 'red' });
    const r = await iyzicoPaymentProvider.refundPayment!(input);
    expect(r.outcome).toBe('failed');
    expect(r.errorCode).toBe('5093');
  });

  it('ağ hatası / zaman aşımı → unknown (başarısız sayılmaz)', async () => {
    sdk.refundImpl = (_r, cb) => cb(new Error('ETIMEDOUT'), null);
    const r = await iyzicoPaymentProvider.refundPayment!(input);
    expect(r.outcome).toBe('unknown');
    expect(r.errorCode).toBe('NETWORK_OR_TIMEOUT');
  });

  it('çözümlenemeyen yanıt → unknown', async () => {
    sdk.refundImpl = (_r, cb) => cb(null, { foo: 'bar' });
    const r = await iyzicoPaymentProvider.refundPayment!(input);
    expect(r.outcome).toBe('unknown');
    expect(r.errorCode).toBe('UNPARSEABLE_RESPONSE');
  });

  it('çok kalemli ödemede v1 isteği gönderilmez → failed', async () => {
    sdk.retrieveItems = [
      { paymentTransactionId: '1', paidPrice: 50 },
      { paymentTransactionId: '2', paidPrice: 50 }
    ];
    const r = await iyzicoPaymentProvider.refundPayment!(input);
    expect(r.outcome).toBe('failed');
    expect(r.errorCode).toBe('MULTI_ITEM_V1_UNSUPPORTED');
    expect(sdk.lastRefundRequest).toBeNull();
  });

  it('geçersiz paymentId → istek gönderilmez, failed', async () => {
    const r = await iyzicoPaymentProvider.refundPayment!({ ...input, paymentId: 'abc' });
    expect(r.outcome).toBe('failed');
    expect(r.errorCode).toBe('PAYMENT_ID_MISSING');
    expect(sdk.lastRefundRequest).toBeNull();
  });

  it('IYZICO_REFUND_API=v2 tek başına yetmez: sandbox doğrulama bayrağı yoksa v1 kullanılır', async () => {
    vi.stubEnv('IYZICO_REFUND_API', 'v2');
    const r = await iyzicoPaymentProvider.refundPayment!(input);
    expect(r.outcome).toBe('succeeded');
    expect(sdk.lastRefundRequest?.paymentTransactionId).toBe('999');
  });

  it('IYZICO_REFUND_API=v2 + IYZICO_REFUND_V2_VERIFIED → paymentId ile v2 isteği', async () => {
    vi.stubEnv('IYZICO_REFUND_API', 'v2');
    vi.stubEnv('IYZICO_REFUND_V2_VERIFIED', 'true');
    const r = await iyzicoPaymentProvider.refundPayment!(input);
    expect(r.outcome).toBe('succeeded');
    expect(sdk.lastRefundRequest?.paymentId).toBe('12345');
    expect(sdk.lastRefundRequest?.paymentTransactionId).toBeUndefined();
  });

  it('çağıran kırılımı verirse retrieve yapılmadan o kırılım iade edilir', async () => {
    // Raporlama (geçmiş kontrolü) kırılımı tanır; checkout retrieve gerekmez
    sdk.retrieveItems = [{ paymentTransactionId: '777', itemId: 'tt-1', paidPrice: 100 }];
    const r = await iyzicoPaymentProvider.refundPayment!({ ...input, paymentTransactionId: '777' });
    expect(r.outcome).toBe('succeeded');
    expect(sdk.lastRefundRequest?.paymentTransactionId).toBe('777');
  });

  it('çağıranın verdiği kırılım sağlayıcı raporlamasında yoksa istek gönderilmez', async () => {
    sdk.retrieveItems = [];
    const r = await iyzicoPaymentProvider.refundPayment!({ ...input, paymentTransactionId: '777' });
    expect(r.outcome).toBe('failed');
    expect(r.errorCode).toBe('PROVIDER_HISTORY_UNVERIFIED');
    expect(sdk.lastRefundRequest).toBeNull();
  });

  it('kırılım tutarını aşan iade gönderilmez (AMOUNT_EXCEEDS_ITEM)', async () => {
    const r = await iyzicoPaymentProvider.refundPayment!({ ...input, amount: 150 });
    expect(r.outcome).toBe('failed');
    expect(r.errorCode).toBe('AMOUNT_EXCEEDS_ITEM');
    expect(sdk.lastRefundRequest).toBeNull();
  });

  it('kart iadesi acil kapatma anahtarı → istek gönderilmez', async () => {
    vi.stubEnv('IYZICO_CARD_REFUND_DISABLED', 'true');
    const r = await iyzicoPaymentProvider.refundPayment!(input);
    expect(r.outcome).toBe('failed');
    expect(r.errorCode).toBe('CARD_REFUND_DISABLED');
    expect(sdk.lastRefundRequest).toBeNull();
  });

  it('başarılı yanıtta dönen tutar istenenden farklı → unknown (kendiliğinden başarılı sayılmaz)', async () => {
    sdk.refundImpl = (_r, cb) => cb(null, { status: 'success', paymentId: '12345', paymentTransactionId: '999', price: 60, currency: 'TRY' });
    const r = await iyzicoPaymentProvider.refundPayment!(input);
    expect(r.outcome).toBe('unknown');
    expect(r.errorCode).toBe('AMOUNT_MISMATCH_IN_RESPONSE');
  });

  it('imza enforce modunda tutmazsa → unknown (SIGNATURE_MISMATCH)', async () => {
    vi.stubEnv('IYZICO_SIGNATURE_MODE', 'enforce');
    sdk.refundImpl = (_r, cb) =>
      cb(null, { status: 'success', paymentId: '12345', paymentTransactionId: '999', price: 100, currency: 'TRY', conversationId: 'ref-1', signature: 'deadbeef' });
    const r = await iyzicoPaymentProvider.refundPayment!(input);
    expect(r.outcome).toBe('unknown');
    expect(r.errorCode).toBe('SIGNATURE_MISMATCH');
  });
});
