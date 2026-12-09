/**
 * Hakediş inceleme sınıflandırması — YALNIZCA RAPORLAMA.
 *
 * Hiçbir kaydı değiştirmez; admin muhasebe ekranında planlı hakedişleri
 * ayırmak için kullanılır. Ödendi/iptal kararı her zaman admin tarafından
 * mevcut işlemlerle, banka dökümü kontrolünden sonra verilir.
 */

export type PayoutReviewCategory =
  | 'verified_paid'
  | 'payable'
  | 'needs_review'
  | 'cancelled_order'
  | 'closed';

export type PayoutReviewReason =
  | 'legacy_tosla'
  | 'test_amount'
  | 'no_active_invoice'
  | 'paid_without_reference';

export interface PayoutReviewInput {
  payoutStatus: string;
  orderStatus: string;
  paymentProvider: string | null | undefined;
  grossAmount: number;
  paymentRef: string | null | undefined;
  invoices: ReadonlyArray<{ status: string; type: string }>;
}

export interface PayoutReview {
  category: PayoutReviewCategory;
  reasons: PayoutReviewReason[];
}

/** 1 TL ve altı brüt tutar canlı ödeme testine işaret eder. */
const TEST_AMOUNT_MAX = 1;

const OPEN_PAYOUT_STATUSES = new Set(['pending', 'scheduled']);
const CLOSED_ORDER_STATUSES = new Set(['cancelled', 'refunded', 'failed', 'expired']);

export function classifyPayout(input: PayoutReviewInput): PayoutReview {
  const reasons: PayoutReviewReason[] = [];

  if (input.payoutStatus === 'paid') {
    if (input.paymentRef?.trim()) return { category: 'verified_paid', reasons };
    return { category: 'needs_review', reasons: ['paid_without_reference'] };
  }
  if (!OPEN_PAYOUT_STATUSES.has(input.payoutStatus)) {
    return { category: 'closed', reasons };
  }
  if (CLOSED_ORDER_STATUSES.has(input.orderStatus)) {
    return { category: 'cancelled_order', reasons };
  }

  if (input.paymentProvider?.trim().toLowerCase() === 'tosla') reasons.push('legacy_tosla');
  if (input.grossAmount <= TEST_AMOUNT_MAX) reasons.push('test_amount');
  const hasActiveInvoice = input.invoices.some(
    (i) => i.status === 'issued' && i.type !== 'credit_note'
  );
  if (!hasActiveInvoice) reasons.push('no_active_invoice');

  return { category: reasons.length > 0 ? 'needs_review' : 'payable', reasons };
}

export const PAYOUT_REVIEW_CATEGORY_LABELS: Record<PayoutReviewCategory, string> = {
  verified_paid: 'Doğrulanmış ödeme',
  payable: 'Ödeme incelemesine uygun',
  needs_review: 'İnceleme gerekli',
  cancelled_order: 'İptal edilmiş sipariş',
  closed: 'Kapalı'
};

export const PAYOUT_REVIEW_REASON_LABELS: Record<PayoutReviewReason, string> = {
  legacy_tosla: 'Eski Tosla tahsilatı',
  test_amount: '1 TL test şüphesi',
  no_active_invoice: 'Aktif fatura yok',
  paid_without_reference: 'Ödendi ama banka referansı yok'
};

export interface PayoutReviewTotals {
  count: number;
  net: number;
}

/** Kategori bazında adet ve net toplam (kuruş hassasiyetinde yuvarlanır). */
export function summarizePayoutReviews(
  rows: ReadonlyArray<{ category: PayoutReviewCategory; netAmount: number }>
): Record<PayoutReviewCategory, PayoutReviewTotals> {
  const out: Record<PayoutReviewCategory, PayoutReviewTotals> = {
    verified_paid: { count: 0, net: 0 },
    payable: { count: 0, net: 0 },
    needs_review: { count: 0, net: 0 },
    cancelled_order: { count: 0, net: 0 },
    closed: { count: 0, net: 0 }
  };
  const cents: Record<PayoutReviewCategory, number> = {
    verified_paid: 0,
    payable: 0,
    needs_review: 0,
    cancelled_order: 0,
    closed: 0
  };
  for (const row of rows) {
    out[row.category].count += 1;
    cents[row.category] += Math.round(row.netAmount * 100);
  }
  for (const key of Object.keys(out) as PayoutReviewCategory[]) {
    out[key].net = cents[key] / 100;
  }
  return out;
}

/**
 * Gerekçe bazında adet ve net toplam (ör. Tosla, 1 TL test şüphesi).
 * Bir kayıt birden fazla gerekçe taşıyabilir; toplamlar birbirinin alt kümesi
 * değildir ve kategorilerle toplanmamalıdır.
 */
export function summarizePayoutReasons(
  rows: ReadonlyArray<{ reasons: ReadonlyArray<PayoutReviewReason>; netAmount: number }>
): Record<PayoutReviewReason, PayoutReviewTotals> {
  const keys: PayoutReviewReason[] = [
    'legacy_tosla',
    'test_amount',
    'no_active_invoice',
    'paid_without_reference'
  ];
  const cents = Object.fromEntries(keys.map((k) => [k, 0])) as Record<PayoutReviewReason, number>;
  const out = Object.fromEntries(keys.map((k) => [k, { count: 0, net: 0 }])) as Record<
    PayoutReviewReason,
    PayoutReviewTotals
  >;
  for (const row of rows) {
    for (const reason of row.reasons) {
      out[reason].count += 1;
      cents[reason] += Math.round(row.netAmount * 100);
    }
  }
  for (const k of keys) out[k].net = cents[k] / 100;
  return out;
}
