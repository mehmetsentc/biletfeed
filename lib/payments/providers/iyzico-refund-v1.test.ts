import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => ({
  retrieve: vi.fn(),
  refund: vi.fn(),
  details: vi.fn(),
  orderFindUnique: vi.fn()
}));

vi.mock('iyzipay', () => {
  class FakeIyzipay {
    static LOCALE = { TR: 'tr' };
    static CURRENCY = { TRY: 'TRY' };
    static BASKET_ITEM_TYPE = { VIRTUAL: 'VIRTUAL' };
    static PAYMENT_GROUP = { PRODUCT: 'PRODUCT' };
    checkoutForm = { retrieve: (req: unknown, cb: (e: unknown, r: unknown) => void) => sdk.retrieve(req, cb) };
    refund = { create: (req: unknown, cb: (e: unknown, r: unknown) => void) => sdk.refund(req, cb) };
    reportingTransactionDetails = { retrieve: (req: unknown, cb: (e: unknown, r: unknown) => void) => sdk.details(req, cb) };
  }
  return { default: FakeIyzipay };
});
vi.mock('@/lib/db/prisma', () => ({
  prisma: { order: { findUnique: sdk.orderFindUnique } }
}));
vi.mock('@/lib/payments/config', () => ({
  getIyzicoBaseUrl: () => 'https://sandbox-api.iyzipay.com',
  isIyzicoConfigured: () => true
}));
vi.mock('@/lib/runtime/deployment-env', () => ({ assertPaymentCallAllowed: () => undefined }));
vi.mock('@/lib/payments/iyzico-checkout-cache', () => ({ cacheIyzicoCheckout: vi.fn() }));

import { checkIyzicoProviderRefundHistory, iyzicoPaymentProvider } from '@/lib/payments/providers/iyzico';

// GÖREV 02 + production hotfix (f2cd70f) birleşimi: iade sonucu `outcome`
// (succeeded | failed | unknown) ve gönderilmeyen isteklerde `errorCode` ile döner.
// Korunan hotfix davranışları: kart iadesi bayrağı varsayılan kapalı, sağlayıcı
// (panel dahil) iade/iptal geçmişi kanıtlanmadan istek gönderilmez.

/** Resmi raporlama detayı şekli (docs.iyzico.com → Raporlama → payment/details). */
function details(over: Record<string, unknown> = {}, itemOver: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    status: 'success',
    payments: [
      {
        paymentId: 12345,
        paymentStatus: 1,
        paymentRefundStatus: 'NOT_REFUNDED',
        cancels: [],
        itemTransactions: [{ paymentTransactionId: 999, paidPrice: 100, refunds: [], ...itemOver }],
        ...over
      }
    ]
  };
}

/** Resmi CheckoutForm sonucu şekli (docs.iyzico.com): kırılımlar itemTransactions[]. */
function retrieved(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    status: 'success',
    paymentStatus: 'SUCCESS',
    paymentId: '12345',
    currency: 'TRY',
    paidPrice: 100,
    itemTransactions: [{ itemId: 'tt-1', paymentTransactionId: '999', paidPrice: 100 }],
    ...over
  };
}

describe('iyzicoPaymentProvider.refundPayment (sahte SDK)', () => {
  beforeEach(() => {
    vi.stubEnv('IYZICO_API_KEY', 'sandbox-test-key');
    vi.stubEnv('IYZICO_SECRET_KEY', 'sandbox-test-secret');
    vi.stubEnv('IYZICO_V1_REFUND_ENABLED', 'true');
    sdk.retrieve.mockReset();
    sdk.refund.mockReset();
    sdk.orderFindUnique.mockReset();
    sdk.orderFindUnique.mockResolvedValue({ paymentSessionId: 'tok-1' });
    sdk.details.mockReset();
    sdk.retrieve.mockImplementation((_r, cb) => cb(null, retrieved()));
    sdk.details.mockImplementation((_r, cb) => cb(null, details()));
  });

  it("raporlama sorgusu siparişin conversationId'siyle yapılır", async () => {
    sdk.refund.mockImplementation((_r, cb) => cb(null, { status: 'success', paymentTransactionId: '999', price: 40 }));
    await iyzicoPaymentProvider.refundPayment!({ orderId: 'o1', paymentId: '12345', amount: 40 });
    expect(sdk.details.mock.calls[0]![0]).toMatchObject({ paymentConversationId: 'o1' });
  });

  it('panelden yapılmış kısmi iade varsa istek gönderilmez (banka yedeği engelli kod)', async () => {
    sdk.details.mockImplementation((_r, cb) => cb(null, details({ paymentRefundStatus: 'PARTIALLY_REFUNDED' })));
    const r = await iyzicoPaymentProvider.refundPayment!({ orderId: 'o1', paymentId: '12345', amount: 40 });
    expect(r).toMatchObject({ ok: false, outcome: 'failed', errorCode: 'PROVIDER_HISTORY_UNVERIFIED' });
    expect(sdk.refund).not.toHaveBeenCalled();
  });

  it('raporlama erişilemezse istek gönderilmez, sonuç belirsiz sayılmaz', async () => {
    sdk.details.mockImplementation((_r, cb) => cb(new Error('net'), null));
    const r = await iyzicoPaymentProvider.refundPayment!({ orderId: 'o1', paymentId: '12345', amount: 40 });
    expect(r).toMatchObject({ ok: false, outcome: 'failed', errorCode: 'PROVIDER_HISTORY_UNVERIFIED' });
    expect(sdk.refund).not.toHaveBeenCalled();
  });

  it('bayrak kapalıyken (varsayılan) hiçbir iyzico çağrısı yapılmaz', async () => {
    vi.stubEnv('IYZICO_V1_REFUND_ENABLED', '');
    const r = await iyzicoPaymentProvider.refundPayment!({ orderId: 'o1', paymentId: '12345', amount: 40 });
    expect(r).toMatchObject({ ok: false, outcome: 'failed', errorCode: 'CARD_REFUND_DISABLED' });
    expect(sdk.retrieve).not.toHaveBeenCalled();
    expect(sdk.details).not.toHaveBeenCalled();
    expect(sdk.refund).not.toHaveBeenCalled();
    expect(sdk.orderFindUnique).not.toHaveBeenCalled();
  });

  it('V1 isteğini paymentTransactionId ile gönderir (paymentId ile değil), kuruşla biçimler', async () => {
    sdk.refund.mockImplementation((_r, cb) => cb(null, { status: 'success', paymentTransactionId: '999', price: 40 }));
    const r = await iyzicoPaymentProvider.refundPayment!({ orderId: 'o1', paymentId: 'iyzico:12345', amount: 40 });
    expect(r).toMatchObject({ ok: true, outcome: 'succeeded', paymentTransactionId: '999' });
    const req = sdk.refund.mock.calls[0]![0] as Record<string, unknown>;
    expect(req.paymentTransactionId).toBe('999');
    expect(req.currency).toBe('TRY');
    expect(Number(req.price)).toBe(40);
    expect(req).not.toHaveProperty('paymentId');
  });

  it('çok kalemli ödemede istek hiç gönderilmez', async () => {
    sdk.retrieve.mockImplementation((_r, cb) =>
      cb(null, retrieved({ itemTransactions: [{ paymentTransactionId: '1', paidPrice: 50 }, { paymentTransactionId: '2', paidPrice: 50 }] }))
    );
    const r = await iyzicoPaymentProvider.refundPayment!({ orderId: 'o1', paymentId: '12345', amount: 40 });
    expect(r).toMatchObject({ ok: false, outcome: 'failed' });
    expect(sdk.refund).not.toHaveBeenCalled();
  });

  it('kalem sorgusu hatası → gönderilmez, kesin ret', async () => {
    sdk.retrieve.mockImplementation((_r, cb) => cb(new Error('net'), null));
    const r = await iyzicoPaymentProvider.refundPayment!({ orderId: 'o1', paymentId: '12345', amount: 40 });
    expect(r).toMatchObject({ ok: false, outcome: 'failed' });
    expect(sdk.refund).not.toHaveBeenCalled();
  });

  it('geçersiz paymentId → gönderilmez', async () => {
    const r = await iyzicoPaymentProvider.refundPayment!({ orderId: 'o1', paymentId: 'iyzico:', amount: 40 });
    expect(r).toMatchObject({ ok: false, outcome: 'failed', errorCode: 'PAYMENT_ID_MISSING' });
    expect(sdk.refund).not.toHaveBeenCalled();
  });

  it('iade çağrısında bağlantı hatası → belirsiz (unknown)', async () => {
    sdk.refund.mockImplementation((_r, cb) => cb(new Error('ECONNRESET'), null));
    const r = await iyzicoPaymentProvider.refundPayment!({ orderId: 'o1', paymentId: '12345', amount: 40 });
    expect(r).toMatchObject({ ok: false, outcome: 'unknown' });
  });
});

describe('checkIyzicoProviderRefundHistory (panelden yapılmış iade/iptal)', () => {
  const ids = { paymentId: '12345', paymentTransactionId: '999' };
  it('temiz geçmiş → izin', () => {
    expect(checkIyzicoProviderRefundHistory(details(), ids)).toEqual({ ok: true });
  });
  it.each([
    ['kısmi iade (panel)', details({ paymentRefundStatus: 'PARTIALLY_REFUNDED' })],
    ['tam iade', details({ paymentRefundStatus: 'TOTALLY_REFUNDED' })],
    ['durum alanı yok', details({ paymentRefundStatus: undefined })],
    ['iptal kaydı', details({ cancels: [{ cancelConversationId: 'x' }] })],
    ['kalemde iade', details({}, { refunds: [{ refundTxId: 1, refundPrice: 10, refundStatus: 1 }] })],
    ['kalem bulunamadı', details({}, { paymentTransactionId: 111 })],
    ['ödeme bulunamadı', details({ paymentId: 777 })],
    ['başarısız sorgu', { status: 'failure' }],
    ['beklenmeyen şekil', { status: 'success' }],
    ['ödeme başarılı değil', details({ paymentStatus: 0 })]
  ])('%s → ret', (_n, d) => {
    expect(checkIyzicoProviderRefundHistory(d as Record<string, unknown>, ids).ok).toBe(false);
  });
  it('aynı sipariş için ikinci başarılı ödeme → ret', () => {
    const d = details();
    (d.payments as unknown[]).push({ paymentId: 55555, paymentStatus: 1, paymentRefundStatus: 'NOT_REFUNDED', itemTransactions: [] });
    expect(checkIyzicoProviderRefundHistory(d, ids).ok).toBe(false);
  });
});

afterEach(() => vi.unstubAllEnvs());
