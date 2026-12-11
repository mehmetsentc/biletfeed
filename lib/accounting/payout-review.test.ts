import { describe, expect, it } from 'vitest';
import {
  classifyPayout,
  PAYOUT_REVIEW_CATEGORY_LABELS,
  summarizePayoutReasons,
  summarizePayoutReviews
} from './payout-review';

const issued = [{ status: 'issued', type: 'e_arsiv' }];
const base = {
  payoutStatus: 'scheduled',
  orderStatus: 'paid',
  paymentProvider: 'iyzico',
  grossAmount: 3000,
  paymentRef: null,
  invoices: issued
};

describe('classifyPayout (yalnız raporlama)', () => {
  it('iade sonrası hakediş düzeltmesi bekleyen kayıt ödenebilir sayılmaz', () => {
    expect(classifyPayout({ ...base, refundAdjustmentPending: true })).toEqual({
      category: 'needs_review',
      reasons: ['refund_adjustment_pending']
    });
  });
  it('ödenmiş hakedişe iade düştüyse doğrulanmış sayılmaz (otomatik geri alma yok, inceleme)', () => {
    expect(
      classifyPayout({ ...base, payoutStatus: 'paid', paymentRef: 'HAVALE-1', refundAdjustmentPending: true })
    ).toEqual({ category: 'needs_review', reasons: ['paid_payout_refund_adjustment'] });
  });
  it('ödenmiş sipariş + iyzico + aktif fatura → ödenebilir', () => {
    expect(classifyPayout(base)).toEqual({ category: 'payable', reasons: [] });
  });
  it('iptal/iade edilmiş siparişin planlı hakedişi ayrı sınıf', () => {
    expect(classifyPayout({ ...base, orderStatus: 'cancelled' }).category).toBe('cancelled_order');
    expect(classifyPayout({ ...base, orderStatus: 'refunded' }).category).toBe('cancelled_order');
  });
  it('Tosla, 1 TL ve aktif faturasız kayıtlar inceleme ister (nedenleriyle)', () => {
    expect(
      classifyPayout({
        ...base,
        paymentProvider: 'tosla',
        grossAmount: 1,
        invoices: [{ status: 'cancelled', type: 'e_fatura' }]
      })
    ).toEqual({ category: 'needs_review', reasons: ['legacy_tosla', 'test_amount', 'no_active_invoice'] });
    expect(classifyPayout({ ...base, invoices: [{ status: 'issued', type: 'credit_note' }] }).reasons).toEqual([
      'no_active_invoice'
    ]);
  });
  it('ödendi: banka referansı varsa doğrulanmış, yoksa inceleme', () => {
    expect(classifyPayout({ ...base, payoutStatus: 'paid', paymentRef: 'EFT-1' }).category).toBe('verified_paid');
    expect(classifyPayout({ ...base, payoutStatus: 'paid', paymentRef: ' ' })).toEqual({
      category: 'needs_review',
      reasons: ['paid_without_reference']
    });
  });
  it('iptal edilmiş hakediş kapalı', () => {
    expect(classifyPayout({ ...base, payoutStatus: 'cancelled', orderStatus: 'refunded' }).category).toBe('closed');
  });
});

describe('summarizePayoutReviews', () => {
  it('kuruş hassasiyetinde toplar (production dağılımı örneği)', () => {
    const s = summarizePayoutReviews([
      { category: 'needs_review', netAmount: 0.9 },
      { category: 'needs_review', netAmount: 0.9 },
      { category: 'needs_review', netAmount: 0.9 },
      { category: 'cancelled_order', netAmount: 2632 },
      { category: 'payable', netAmount: 1350 }
    ]);
    expect(s.needs_review).toEqual({ count: 3, net: 2.7 });
    expect(s.cancelled_order).toEqual({ count: 1, net: 2632 });
    expect(s.payable).toEqual({ count: 1, net: 1350 });
    expect(s.verified_paid).toEqual({ count: 0, net: 0 });
  });
});

describe('summarizePayoutReasons', () => {
  it('Tosla ve test şüphesini ayrı sayar (kayıt birden çok gerekçede olabilir)', () => {
    const r = summarizePayoutReasons([
      { reasons: ['legacy_tosla', 'test_amount', 'no_active_invoice'], netAmount: 0.9 },
      { reasons: ['legacy_tosla'], netAmount: 1000 },
      { reasons: [], netAmount: 1350 }
    ]);
    expect(r.legacy_tosla).toEqual({ count: 2, net: 1000.9 });
    expect(r.test_amount).toEqual({ count: 1, net: 0.9 });
    expect(r.no_active_invoice).toEqual({ count: 1, net: 0.9 });
    expect(r.paid_without_reference).toEqual({ count: 0, net: 0 });
  });
});

describe('etiketler', () => {
  it('mutabakatsız kayıt kesinleşmiş ödeme gibi etiketlenmez', () => {
    expect(PAYOUT_REVIEW_CATEGORY_LABELS.payable).toBe('Ödeme incelemesine uygun');
  });
});
