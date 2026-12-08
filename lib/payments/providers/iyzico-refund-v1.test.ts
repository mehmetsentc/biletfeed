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

import {
  checkIyzicoProviderRefundHistory,
  iyzicoPaymentProvider,
  mapIyzicoV1RefundResult,
  planIyzicoV1Refund,
  toMinorUnits
} from '@/lib/payments/providers/iyzico';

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

describe('planIyzicoV1Refund', () => {
  it('tek kalem: itemTransactions içinden paymentTransactionId seçer, tutar kuruşla biçimlenir', () => {
    const p = planIyzicoV1Refund(retrieved(), { paymentId: '12345', amount: 33.33 });
    expect(p).toEqual({ ok: true, paymentTransactionId: '999', price: '33.33', amountMinor: 3333 });
  });

  it('eski alan paymentItems (yanlış alan) tek başına kabul edilmez', () => {
    const r = retrieved({ itemTransactions: undefined, paymentItems: [{ paymentTransactionId: '999', paidPrice: 100 }] });
    const p = planIyzicoV1Refund(r, { paymentId: '12345', amount: 10 });
    expect(p.ok).toBe(false);
    if (!p.ok) expect(p.error).toMatch(/itemTransactions/);
  });

  it('birden fazla kalem → reddedilir (banka iadesine düşülebilir)', () => {
    const r = retrieved({
      paidPrice: 100,
      itemTransactions: [
        { paymentTransactionId: '1', paidPrice: 60 },
        { paymentTransactionId: '2', paidPrice: 40 }
      ]
    });
    const p = planIyzicoV1Refund(r, { paymentId: '12345', amount: 10 });
    expect(p).toMatchObject({ ok: false, blockFallback: false });
  });

  it.each([
    ['ödeme kimliği uyuşmazlığı', retrieved({ paymentId: '777' }), /kimliği/],
    ['para birimi', retrieved({ currency: 'USD' }), /TRY/],
    ['başarısız ödeme', retrieved({ paymentStatus: 'FAILURE' }), /başarılı/],
    ['eksik paymentTransactionId', retrieved({ itemTransactions: [{ paidPrice: 100 }] }), /paymentTransactionId/],
    ['sayısal olmayan paymentTransactionId', retrieved({ itemTransactions: [{ paymentTransactionId: 'abc', paidPrice: 100 }] }), /paymentTransactionId/],
    ['kalem ↔ ödeme tutarı tutarsız', retrieved({ paidPrice: 120 }), /tutarlı/]
  ])('%s → reddedilir ve banka iadesine düşülmez', (_n, r, re) => {
    const p = planIyzicoV1Refund(r, { paymentId: '12345', amount: 10 });
    expect(p.ok).toBe(false);
    if (!p.ok) {
      expect(p.blockFallback).toBe(true);
      expect(p.error).toMatch(re);
    }
  });

  it('kalem tutarını aşan iade reddedilir; tam tutar kabul edilir', () => {
    expect(planIyzicoV1Refund(retrieved(), { paymentId: '12345', amount: 100.01 }).ok).toBe(false);
    expect(planIyzicoV1Refund(retrieved(), { paymentId: '12345', amount: 100 })).toMatchObject({ ok: true, price: '100.00' });
    expect(planIyzicoV1Refund(retrieved(), { paymentId: '12345', amount: 0 }).ok).toBe(false);
  });

  it('kuruş dönüşümü float hatası üretmez', () => {
    expect(toMinorUnits('0.29')).toBe(29);
    expect(toMinorUnits(1.005 * 100 / 100)).toBe(100);
    expect(toMinorUnits('19.99')).toBe(1999);
    expect(toMinorUnits('x')).toBeNull();
  });
});

describe('mapIyzicoV1RefundResult', () => {
  const plan = { paymentTransactionId: '999', amountMinor: 5000 };
  it('success + eşleşen kalem/tutar → başarılı', () => {
    expect(mapIyzicoV1RefundResult({ status: 'success', paymentTransactionId: '999', price: 50 }, plan)).toEqual({
      ok: true,
      providerRefundId: 'iyzico-refund-tx:999'
    });
  });
  it('failure → kesin başarısız (belirsiz değil)', () => {
    const r = mapIyzicoV1RefundResult({ status: 'failure', errorMessage: 'x' }, plan);
    expect(r).toEqual({ ok: false, error: 'x' });
  });
  it('success ama tutar farklı → belirsiz', () => {
    expect(mapIyzicoV1RefundResult({ status: 'success', paymentTransactionId: '999', price: 60 }, plan)).toMatchObject({ ok: false, uncertain: true });
  });
  it('bilinmeyen status → belirsiz', () => {
    expect(mapIyzicoV1RefundResult({}, plan)).toMatchObject({ ok: false, uncertain: true });
  });
});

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

  it('raporlama sorgusu siparişin conversationId\'siyle yapılır', async () => {
    sdk.refund.mockImplementation((_r, cb) => cb(null, { status: 'success', paymentTransactionId: '999', price: 40 }));
    await iyzicoPaymentProvider.refundPayment!({ orderId: 'o1', paymentId: '12345', amount: 40 });
    expect(sdk.details.mock.calls[0]![0]).toMatchObject({ paymentConversationId: 'o1' });
  });

  it('panelden yapılmış kısmi iade varsa istek gönderilmez, banka iadesine düşülmez', async () => {
    sdk.details.mockImplementation((_r, cb) => cb(null, details({ paymentRefundStatus: 'PARTIALLY_REFUNDED' })));
    const r = await iyzicoPaymentProvider.refundPayment!({ orderId: 'o1', paymentId: '12345', amount: 40 });
    expect(r).toMatchObject({ ok: false, blockFallback: true });
    expect(sdk.refund).not.toHaveBeenCalled();
  });

  it('raporlama erişilemezse istek gönderilmez', async () => {
    sdk.details.mockImplementation((_r, cb) => cb(new Error('net'), null));
    const r = await iyzicoPaymentProvider.refundPayment!({ orderId: 'o1', paymentId: '12345', amount: 40 });
    expect(r).toMatchObject({ ok: false, blockFallback: true });
    expect(r.uncertain).toBeUndefined();
    expect(sdk.refund).not.toHaveBeenCalled();
  });

  it('bayrak kapalıyken (varsayılan) hiçbir iyzico çağrısı yapılmaz, banka iadesine düşülebilir', async () => {
    vi.stubEnv('IYZICO_V1_REFUND_ENABLED', '');
    const r = await iyzicoPaymentProvider.refundPayment!({ orderId: 'o1', paymentId: '12345', amount: 40 });
    expect(r.ok).toBe(false);
    expect(r.blockFallback).toBeUndefined();
    expect(r.uncertain).toBeUndefined();
    expect(sdk.retrieve).not.toHaveBeenCalled();
    expect(sdk.details).not.toHaveBeenCalled();
    expect(sdk.refund).not.toHaveBeenCalled();
    expect(sdk.orderFindUnique).not.toHaveBeenCalled();
  });

  it('V1 isteğini paymentTransactionId ile gönderir (paymentId ile değil)', async () => {
    sdk.refund.mockImplementation((_r, cb) => cb(null, { status: 'success', paymentTransactionId: '999', price: 40 }));
    const r = await iyzicoPaymentProvider.refundPayment!({ orderId: 'o1', paymentId: 'iyzico:12345', amount: 40 });
    expect(r).toEqual({ ok: true, providerRefundId: 'iyzico-refund-tx:999' });
    const req = sdk.refund.mock.calls[0]![0] as Record<string, unknown>;
    expect(req.paymentTransactionId).toBe('999');
    expect(req.price).toBe('40.00');
    expect(req.currency).toBe('TRY');
    expect(req).not.toHaveProperty('paymentId');
  });

  it('çok kalemli ödemede istek hiç gönderilmez', async () => {
    sdk.retrieve.mockImplementation((_r, cb) =>
      cb(null, retrieved({ itemTransactions: [{ paymentTransactionId: '1', paidPrice: 50 }, { paymentTransactionId: '2', paidPrice: 50 }] }))
    );
    const r = await iyzicoPaymentProvider.refundPayment!({ orderId: 'o1', paymentId: '12345', amount: 40 });
    expect(r.ok).toBe(false);
    expect(sdk.refund).not.toHaveBeenCalled();
  });

  it('sorgu hatası → gönderilmez, kesin ret', async () => {
    sdk.retrieve.mockImplementation((_r, cb) => cb(new Error('net'), null));
    const r = await iyzicoPaymentProvider.refundPayment!({ orderId: 'o1', paymentId: '12345', amount: 40 });
    expect(r).toMatchObject({ ok: false });
    expect(r.uncertain).toBeUndefined();
    expect(sdk.refund).not.toHaveBeenCalled();
  });

  it('checkout token yoksa gönderilmez', async () => {
    sdk.orderFindUnique.mockResolvedValue({ paymentSessionId: null });
    const r = await iyzicoPaymentProvider.refundPayment!({ orderId: 'o1', paymentId: '12345', amount: 40 });
    expect(r.ok).toBe(false);
    expect(sdk.retrieve).not.toHaveBeenCalled();
    expect(sdk.refund).not.toHaveBeenCalled();
  });

  it('geçersiz paymentId → gönderilmez, banka iadesine düşülmez', async () => {
    const r = await iyzicoPaymentProvider.refundPayment!({ orderId: 'o1', paymentId: 'iyzico:', amount: 40 });
    expect(r).toMatchObject({ ok: false, blockFallback: true });
    expect(sdk.refund).not.toHaveBeenCalled();
  });

  it('iade çağrısında bağlantı hatası → belirsiz', async () => {
    sdk.refund.mockImplementation((_r, cb) => cb(new Error('ECONNRESET'), null));
    const r = await iyzicoPaymentProvider.refundPayment!({ orderId: 'o1', paymentId: '12345', amount: 40 });
    expect(r).toMatchObject({ ok: false, uncertain: true });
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
