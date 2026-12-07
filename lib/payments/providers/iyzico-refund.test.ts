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
        cb(null, { status: 'success', paymentItems: sdk.retrieveItems })
    };
    refund = {
      create: (r: Record<string, unknown>, cb: (e: Error | null, res: unknown) => void) => {
        sdk.lastRefundRequest = r;
        sdk.refundImpl(r, cb);
      }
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
    sdk.retrieveItems = [{ paymentTransactionId: '999' }];
    sdk.refundImpl = (_r, cb) => cb(null, { status: 'success', paymentTransactionId: '999' });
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
    sdk.retrieveItems = [{ paymentTransactionId: '1' }, { paymentTransactionId: '2' }];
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

  it('IYZICO_REFUND_API=v2 → paymentId ile v2 isteği', async () => {
    vi.stubEnv('IYZICO_REFUND_API', 'v2');
    const r = await iyzicoPaymentProvider.refundPayment!(input);
    expect(r.outcome).toBe('succeeded');
    expect(sdk.lastRefundRequest?.paymentId).toBe('12345');
    expect(sdk.lastRefundRequest?.paymentTransactionId).toBeUndefined();
  });
});
