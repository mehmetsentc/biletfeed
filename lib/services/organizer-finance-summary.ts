import type { Prisma } from '@prisma/client';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { excludeNonSaleProviders } from '@/lib/tickets/print/constants';
import {
  classifyPayout,
  summarizePayoutReviews,
  type PayoutReviewCategory,
  type PayoutReviewTotals
} from '@/lib/accounting/payout-review';

/**
 * Organizatör finansal özeti — YALNIZCA RAPORLAMA.
 *
 * Yeni hesaplama yapmaz: siparişlerde saklanan tutarlar ve sistemin ürettiği
 * hakediş (OrganizerPayout) kayıtları kuruş hassasiyetinde toplanır. Hakediş
 * sınıflandırması admin muhasebesiyle aynı `classifyPayout` fonksiyonudur.
 * Sağlayıcı kesintisi yalnız mutabakatı tamamlanmış (reconciled) kayıtlardan
 * kesin değer olarak verilir; kalanlar "doğrulanmadı" olarak işaretlenir.
 * Her sorgu organizerId ile sınırlıdır.
 */

export type FinanceRange = { from?: Date; to?: Date };

export type FinanceQuery = {
  eventId?: string;
  fromStr?: string;
  toStr?: string;
  range: FinanceRange;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** YYYY-MM-DD → İstanbul günü başı/sonu (UTC+3, yaz saati yok). */
function istanbulDay(value: string | undefined, endOfDay: boolean): Date | undefined {
  if (!value || !DATE_RE.test(value)) return undefined;
  const d = new Date(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}+03:00`);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export function parseFinanceQuery(params: {
  etkinlik?: string;
  baslangic?: string;
  bitis?: string;
}): FinanceQuery {
  const eventId = params.etkinlik && /^[0-9a-f-]{36}$/i.test(params.etkinlik) ? params.etkinlik : undefined;
  let from = istanbulDay(params.baslangic, false);
  let to = istanbulDay(params.bitis, true);
  let fromStr = from ? params.baslangic : undefined;
  let toStr = to ? params.bitis : undefined;
  if (from && to && from > to) {
    [from, to] = [istanbulDay(params.bitis, false), istanbulDay(params.baslangic, true)];
    [fromStr, toStr] = [toStr, fromStr];
  }
  return { eventId, fromStr, toStr, range: { from, to } };
}

function toCents(n: number | null | undefined): number {
  return Math.round((n ?? 0) * 100);
}

export type FinanceSummary = {
  sales: {
    paidOrderCount: number;
    ticketsSold: number;
    grossCents: number;
    discountCents: number;
    commissionCents: number;
  };
  payouts: {
    recordCount: number;
    estimatedNetCents: number;
    scheduled: { count: number; netCents: number };
    review: Record<PayoutReviewCategory, PayoutReviewTotals>;
  };
  providerFees: {
    verifiedCents: number;
    verifiedCount: number;
    unverifiedCount: number;
  };
  cancelled: { count: number; totalCents: number };
  refunded: { count: number; totalCents: number };
  refundRequests: { open: number; completed: number };
};

export function buildFinanceOrderWhere(
  organizerId: string,
  q: Pick<FinanceQuery, 'eventId' | 'range'>
): Prisma.OrderWhereInput {
  if (!organizerId) throw new Error('organizerId zorunlu');
  const createdAt: Prisma.DateTimeFilter = {};
  if (q.range.from) createdAt.gte = q.range.from;
  if (q.range.to) createdAt.lte = q.range.to;
  return {
    organizerId,
    deletedAt: null,
    paymentProvider: excludeNonSaleProviders(),
    ...(q.eventId ? { eventId: q.eventId } : {}),
    ...(q.range.from || q.range.to ? { createdAt } : {})
  };
}

export async function getOrganizerFinanceSummary(
  organizerId: string,
  q: FinanceQuery
): Promise<FinanceSummary> {
  await ensureDbConnection();
  const orderWhere = buildFinanceOrderWhere(organizerId, q);

  const [byStatus, ticketItems, payouts, recon, refundReqs] = await Promise.all([
    prisma.order.groupBy({
      by: ['status'],
      where: orderWhere,
      _count: { _all: true },
      _sum: { total: true, discount: true, commission: true }
    }),
    prisma.orderItem.aggregate({
      where: { order: { ...orderWhere, status: 'paid' } },
      _sum: { quantity: true }
    }),
    prisma.organizerPayout.findMany({
      where: { organizerId, order: orderWhere },
      select: {
        status: true,
        grossAmount: true,
        netAmount: true,
        paymentRef: true,
        order: {
          select: {
            status: true,
            paymentProvider: true,
            invoices: { select: { status: true, type: true } }
          }
        }
      }
    }),
    prisma.paymentReconciliation.groupBy({
      by: ['status'],
      where: { order: { ...orderWhere, status: 'paid' } },
      _count: { _all: true },
      _sum: { feeAmount: true }
    }),
    prisma.orderRefundRequest.groupBy({
      by: ['status'],
      where: { organizerId, order: orderWhere },
      _count: { _all: true }
    })
  ]);

  const status = (s: string) => byStatus.find((r) => r.status === s);
  const paid = status('paid');

  const reviewed = payouts.map((p) => ({
    status: p.status,
    netAmount: p.netAmount,
    category: classifyPayout({
      payoutStatus: p.status,
      orderStatus: p.order.status,
      paymentProvider: p.order.paymentProvider,
      grossAmount: p.grossAmount,
      paymentRef: p.paymentRef,
      invoices: p.order.invoices
    }).category
  }));

  let estimatedNetCents = 0;
  let scheduledCount = 0;
  let scheduledCents = 0;
  for (const r of reviewed) {
    if (r.category === 'cancelled_order' || r.category === 'closed') continue;
    estimatedNetCents += toCents(r.netAmount);
    if (r.status === 'scheduled') {
      scheduledCount += 1;
      scheduledCents += toCents(r.netAmount);
    }
  }

  const reconciled = recon.find((r) => r.status === 'reconciled');
  const unverifiedCount = recon
    .filter((r) => r.status !== 'reconciled')
    .reduce((n, r) => n + r._count._all, 0);

  return {
    sales: {
      paidOrderCount: paid?._count._all ?? 0,
      ticketsSold: ticketItems._sum.quantity ?? 0,
      grossCents: toCents(paid?._sum.total),
      discountCents: toCents(paid?._sum.discount),
      commissionCents: toCents(paid?._sum.commission)
    },
    payouts: {
      recordCount: payouts.length,
      estimatedNetCents,
      scheduled: { count: scheduledCount, netCents: scheduledCents },
      review: summarizePayoutReviews(reviewed)
    },
    providerFees: {
      verifiedCents: toCents(reconciled?._sum.feeAmount),
      verifiedCount: reconciled?._count._all ?? 0,
      unverifiedCount
    },
    cancelled: {
      count: status('cancelled')?._count._all ?? 0,
      totalCents: toCents(status('cancelled')?._sum.total)
    },
    refunded: {
      count: status('refunded')?._count._all ?? 0,
      totalCents: toCents(status('refunded')?._sum.total)
    },
    refundRequests: {
      open: refundReqs
        .filter((r) => r.status === 'pending' || r.status === 'approved')
        .reduce((n, r) => n + r._count._all, 0),
      completed: refundReqs.find((r) => r.status === 'completed')?._count._all ?? 0
    }
  };
}
