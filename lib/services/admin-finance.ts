/**
 * GÖREV 02 — Admin finansal gözlem (İade işlemleri sayfası).
 * GÖREV 03 — Finansal kontrol merkezi: aynı servis/panel genişletildi
 * (metrikler, filtreler, sağlayıcı mutabakatı bulguları ve çalıştırmaları).
 * Müşteri kişisel verisi döndürülmez (sipariş referansı, etkinlik, tutar, durum).
 */
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { handleVerifiedPayment } from '@/lib/payments/captures';
import { RefundRejectedError } from '@/lib/payments/refunds';
import type { PaymentProviderName } from '@/lib/payments/types';
import { financialFlagsSummary } from '@/lib/payments/financial-flags';
import { toMinor } from '@/lib/payments/money';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { istanbulDayRange } from '@/lib/payments/provider-recon/time';
import { FINDING_TYPES } from '@/lib/payments/provider-recon/engine';

const DAY = 24 * 60 * 60 * 1000;

export const financeFiltersSchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  eventId: z.string().uuid().optional(),
  organizerId: z.string().uuid().optional(),
  orderStatus: z.enum(['pending', 'paid', 'cancelled', 'refunded']).optional(),
  paymentStatus: z.enum(['captured', 'fulfilled', 'refund_required', 'manual_review', 'refunded', 'resolved']).optional(),
  refundStatus: z.enum(['pending', 'processing', 'succeeded', 'failed', 'unknown', 'manual_review']).optional(),
  reconStatus: z.enum(['open', 'acknowledged', 'resolved', 'ignored']).optional(),
  provider: z.string().trim().min(1).max(30).optional(),
  /** sağlayıcı ödeme no, sağlayıcı işlem no, iade no veya sipariş referansı (ilk 8+) */
  txId: z.string().trim().min(4).max(100).optional()
});
export type FinanceFilters = z.infer<typeof financeFiltersSchema>;

export function parseFinanceFilters(sp: URLSearchParams): FinanceFilters {
  const raw: Record<string, string> = {};
  for (const k of Object.keys(financeFiltersSchema.shape)) {
    const v = sp.get(k);
    if (v) raw[k] = v;
  }
  const parsed = financeFiltersSchema.safeParse(raw);
  return parsed.success ? parsed.data : {};
}

/** Tarih filtresi (Europe/Istanbul günleri); verilmezse son 30 gün */
function dateWindow(f: FinanceFilters, now: Date): { gte: Date; lt: Date } {
  const gte = f.from ? istanbulDayRange(f.from).start : new Date(now.getTime() - 30 * DAY);
  const lt = f.to ? istanbulDayRange(f.to).end : new Date(now.getTime() + 60_000);
  return { gte, lt };
}

function orderWhere(f: FinanceFilters): Prisma.OrderWhereInput {
  return {
    ...(f.eventId ? { eventId: f.eventId } : {}),
    ...(f.organizerId ? { organizerId: f.organizerId } : {}),
    ...(f.orderStatus ? { status: f.orderStatus } : {})
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function captureWhere(f: FinanceFilters, window: { gte: Date; lt: Date }): Prisma.PaymentCaptureWhereInput {
  const ow = orderWhere(f);
  const and: Prisma.PaymentCaptureWhereInput[] = [{ createdAt: window }];
  if (Object.keys(ow).length) and.push({ order: ow });
  if (f.provider) and.push({ provider: f.provider });
  if (f.paymentStatus) and.push({ status: f.paymentStatus });
  if (f.txId) {
    and.push({
      OR: [
        { providerPaymentId: f.txId },
        ...(UUID.test(f.txId) ? [{ id: f.txId }, { orderId: f.txId }] : [])
      ]
    });
  }
  return { AND: and };
}

function refundWhere(f: FinanceFilters, window: { gte: Date; lt: Date }): Prisma.PaymentRefundWhereInput {
  const ow = orderWhere(f);
  const and: Prisma.PaymentRefundWhereInput[] = [{ createdAt: window }];
  if (Object.keys(ow).length) and.push({ order: ow });
  if (f.provider) and.push({ provider: f.provider });
  if (f.refundStatus) and.push({ status: f.refundStatus });
  if (f.txId) {
    and.push({
      OR: [
        { providerPaymentId: f.txId },
        { providerRefundId: { contains: f.txId } },
        { items: { some: { OR: [{ paymentTransactionId: f.txId }, { providerRefundRef: { contains: f.txId } }] } } },
        ...(UUID.test(f.txId) ? [{ id: f.txId }, { orderId: f.txId }] : [])
      ]
    });
  }
  return { AND: and };
}

async function orderIdsFor(f: FinanceFilters): Promise<string[] | null> {
  const ow = orderWhere(f);
  if (!Object.keys(ow).length) return null;
  const rows = await prisma.order.findMany({ where: ow, select: { id: true }, take: 5000 });
  return rows.map((r) => r.id);
}

function findingWhere(
  f: FinanceFilters & { type?: string; severity?: string },
  window: { gte: Date; lt: Date } | null,
  orderIds: string[] | null
): Prisma.ProviderReconFindingWhereInput {
  const and: Prisma.ProviderReconFindingWhereInput[] = [];
  if (window) and.push({ lastSeenAt: window });
  if (f.reconStatus) and.push({ status: f.reconStatus });
  if (f.type) and.push({ type: f.type });
  if (f.severity === 'info' || f.severity === 'warning' || f.severity === 'critical') and.push({ severity: f.severity });
  if (f.provider) and.push({ provider: f.provider });
  if (orderIds) and.push({ orderId: { in: orderIds } });
  if (f.txId) {
    and.push({
      OR: [
        { providerPaymentId: f.txId },
        { providerTxId: f.txId },
        ...(UUID.test(f.txId) ? [{ orderId: f.txId }, { refundId: f.txId }, { captureId: f.txId }] : [])
      ]
    });
  }
  return { AND: and };
}

const sumOf = (agg: { _sum?: { amountMinor?: number | null } | null }) => agg._sum?.amountMinor ?? 0;

/**
 * GÖREV 03 — Finansal kontrol merkezi metrikleri. Yalnızca gerçek veri.
 * "Net müşteri tahsilatı" = doğrulanmış tahsilat − başarılı iade; kâr,
 * organizatör ödemesi veya banka neti DEĞİLDİR (komisyon/kesinti içermez).
 */
async function controlCenterMetrics(f: FinanceFilters, now: Date) {
  const window = dateWindow(f, now);
  const cw = captureWhere({ ...f, paymentStatus: undefined }, window);
  const rw = refundWhere({ ...f, refundStatus: undefined }, window);
  const orderIds = await orderIdsFor(f);
  const fw = findingWhere({ ...f, reconStatus: undefined }, null, orderIds);
  const [verified, refundOk, refundPending, refundUncertain, refundRequired, findingsOpen, runsOk, lastOk] = await Promise.all([
    prisma.paymentCapture.aggregate({
      where: { AND: [cw, { status: { in: ['captured', 'fulfilled', 'refund_required', 'refunded', 'resolved'] } }] },
      _sum: { amountMinor: true },
      _count: { _all: true }
    }),
    prisma.paymentRefund.aggregate({ where: { AND: [rw, { status: 'succeeded' }] }, _sum: { amountMinor: true }, _count: { _all: true } }),
    prisma.paymentRefund.aggregate({ where: { AND: [rw, { status: { in: ['pending', 'processing'] } }] }, _sum: { amountMinor: true }, _count: { _all: true } }),
    prisma.paymentRefund.aggregate({ where: { AND: [rw, { status: { in: ['unknown', 'manual_review'] } }] }, _sum: { amountMinor: true }, _count: { _all: true } }),
    prisma.paymentCapture.count({ where: { AND: [cw, { status: 'refund_required' }] } }),
    prisma.providerReconFinding.groupBy({ by: ['severity'], where: { AND: [fw, { status: { in: ['open', 'acknowledged'] } }] }, _count: { _all: true } }),
    prisma.providerReconRun.count({ where: { status: 'succeeded', mode: { in: ['dry_run', 'reconciliation'] }, finishedAt: window } }),
    prisma.providerReconRun.findFirst({
      where: { status: 'succeeded', mode: { in: ['dry_run', 'reconciliation'] } },
      orderBy: { finishedAt: 'desc' },
      select: { finishedAt: true, mode: true, scopeKey: true }
    })
  ]);
  const count = (a: { _count?: unknown }) => ((a._count as { _all?: number } | undefined)?._all ?? 0);
  const verifiedMinor = sumOf(verified);
  const refundedMinor = sumOf(refundOk);
  const bySeverity = Object.fromEntries(findingsOpen.map((g) => [g.severity, (g._count as { _all: number })._all]));
  return {
    window: { from: window.gte, to: window.lt },
    verifiedCaptures: { count: count(verified), amountMinor: verifiedMinor },
    succeededRefunds: { count: count(refundOk), amountMinor: refundedMinor },
    netCustomerCollectionMinor: verifiedMinor - refundedMinor,
    pendingRefunds: { count: count(refundPending), amountMinor: sumOf(refundPending) },
    uncertainRefunds: { count: count(refundUncertain), amountMinor: sumOf(refundUncertain) },
    refundRequiredOrders: refundRequired,
    reconciliationDifferences: {
      open: Object.values(bySeverity).reduce((s, n) => s + n, 0),
      critical: bySeverity.critical ?? 0,
      warning: bySeverity.warning ?? 0,
      info: bySeverity.info ?? 0
    },
    successfulReconciliations: runsOk,
    lastSuccessfulReconciliation: lastOk ? { at: lastOk.finishedAt, mode: lastOk.mode, scope: lastOk.scopeKey } : null
  };
}

export async function getFinanceOverview(now = new Date(), filters: FinanceFilters = {}) {
  await ensureDbConnection();
  const since = new Date(now.getTime() - 30 * DAY);
  const ow = orderWhere(filters);
  const queueCaptureWhere: Prisma.PaymentCaptureWhereInput = {
    AND: [
      { status: filters.paymentStatus ? filters.paymentStatus : { in: ['captured', 'refund_required', 'manual_review'] } },
      ...(Object.keys(ow).length ? [{ order: ow }] : []),
      ...(filters.provider ? [{ provider: filters.provider }] : []),
      ...(filters.txId ? [captureWhere({ txId: filters.txId }, { gte: new Date(0), lt: new Date(now.getTime() + 60_000) })] : [])
    ]
  };
  const queueRefundWhere: Prisma.PaymentRefundWhereInput = {
    AND: [
      { status: filters.refundStatus ? filters.refundStatus : { in: ['pending', 'processing', 'unknown', 'manual_review'] } },
      ...(Object.keys(ow).length ? [{ order: ow }] : []),
      ...(filters.provider ? [{ provider: filters.provider }] : []),
      ...(filters.txId ? [refundWhere({ txId: filters.txId }, { gte: new Date(0), lt: new Date(now.getTime() + 60_000) })] : [])
    ]
  };

  const [
    capturesFulfilled30d,
    failedPayments30d,
    paidWithoutTickets,
    captureQueue,
    refundQueue,
    recentRefunds,
    refundCounts,
    accountingQueue,
    accountingCounts,
    control,
    recon
  ] = await Promise.all([
    prisma.paymentCapture.count({ where: { status: 'fulfilled', createdAt: { gte: since } } }),
    prisma.transaction.count({ where: { status: 'failed', updatedAt: { gte: since } } }),
    prisma.order.findMany({
      where: {
        status: 'paid',
        total: { gt: 0 },
        deletedAt: null,
        paymentProvider: filters.provider ? filters.provider : { notIn: ['free', 'invitation'] },
        purchasedTickets: { none: {} },
        ...(filters.eventId ? { eventId: filters.eventId } : {}),
        ...(filters.organizerId ? { organizerId: filters.organizerId } : {})
      },
      select: { id: true, total: true, paidAt: true, paymentProvider: true, event: { select: { title: true } } },
      orderBy: { paidAt: 'desc' },
      take: 50
    }),
    prisma.paymentCapture.findMany({
      where: queueCaptureWhere,
      include: { order: { select: { id: true, total: true, status: true, event: { select: { title: true } } } } },
      orderBy: { createdAt: 'asc' },
      take: 100
    }),
    prisma.paymentRefund.findMany({
      where: queueRefundWhere,
      include: { order: { select: { id: true, total: true, status: true, event: { select: { title: true } } } } },
      orderBy: { createdAt: 'asc' },
      take: 100
    }),
    prisma.paymentRefund.findMany({
      where: { createdAt: { gte: since } },
      include: { order: { select: { id: true, event: { select: { title: true } } } } },
      orderBy: { createdAt: 'desc' },
      take: 50
    }),
    prisma.paymentRefund.groupBy({
      by: ['status'],
      where: { createdAt: { gte: since } },
      _count: { _all: true },
      _sum: { amountMinor: true }
    }),
    // RC muhasebe: tahsilattan AYRI fatura/muhasebe durumu (lib/accounting/jobs.ts)
    prisma.accountingJob.findMany({
      where: { status: { in: ['pending', 'processing', 'failed', 'manual_review'] } },
      include: { order: { select: { id: true, total: true, status: true, event: { select: { title: true } } } } },
      // Enum sırası pending < processing < succeeded < failed < manual_review:
      // desc → önce manuel inceleme ve hatalar; çok sayıda bekleyen iş sorunları gizlemesin
      orderBy: [{ status: 'desc' }, { createdAt: 'asc' }],
      take: 100
    }),
    prisma.accountingJob.groupBy({
      by: ['status'],
      _count: { _all: true }
    }),
    controlCenterMetrics(filters, now),
    listReconciliation({ ...filters, status: filters.reconStatus })
  ]);

  const ref = (o: { id: string }) => o.id.slice(0, 8);
  return {
    summary: {
      capturesFulfilled30d,
      failedPayments30d,
      paidWithoutTickets: paidWithoutTickets.length,
      capturesAwaiting: captureQueue.filter((c) => c.status === 'captured').length,
      refundRequired: captureQueue.filter((c) => c.status === 'refund_required').length,
      manualReview:
        captureQueue.filter((c) => c.status === 'manual_review').length +
        refundQueue.filter((r) => r.status === 'manual_review').length +
        control.reconciliationDifferences.critical,
      refundsPending: refundQueue.filter((r) => r.status === 'pending' || r.status === 'processing').length,
      refundsUnknown: refundQueue.filter((r) => r.status === 'unknown').length,
      refunds30d: refundCounts.map((g) => ({
        status: g.status,
        count: (g._count as { _all: number })._all,
        amountMinor: g._sum?.amountMinor ?? 0
      })),
      accountingJobs: Object.fromEntries(
        accountingCounts.map((g) => [g.status, (g._count as { _all: number })._all])
      ) as Record<string, number>
    },
    flags: financialFlagsSummary(),
    control: { ...control, paidWithoutTickets: paidWithoutTickets.length },
    reconciliation: recon,
    filters,
    paidWithoutTickets: paidWithoutTickets.map((o) => ({
      orderId: o.id,
      orderRef: ref(o),
      event: o.event?.title ?? null,
      totalMinor: toMinor(o.total) ?? 0,
      paidAt: o.paidAt,
      provider: o.paymentProvider
    })),
    captures: captureQueue.map((c) => ({
      id: c.id,
      orderId: c.orderId,
      orderRef: ref(c.order),
      event: c.order.event?.title ?? null,
      orderStatus: c.order.status,
      amountMinor: c.amountMinor ?? toMinor(c.order.total) ?? 0,
      paymentIdConflict: Boolean((c.metadata as Record<string, unknown> | null)?.paymentIdConflict),
      status: c.status,
      reason: c.reason,
      attempts: c.attempts,
      createdAt: c.createdAt
    })),
    refunds: refundQueue.map((r) => ({
      id: r.id,
      orderId: r.orderId,
      orderRef: ref(r.order),
      event: r.order.event?.title ?? null,
      amountMinor: r.amountMinor,
      status: r.status,
      errorCode: r.errorCode,
      ticketCount: r.ticketIds.length,
      captureId: r.captureId,
      createdAt: r.createdAt
    })),
    accountingJobs: accountingQueue.map((j) => {
      const steps = (j.steps ?? {}) as Record<string, { status?: string }>;
      return {
        id: j.id,
        kind: j.kind,
        orderId: j.orderId,
        orderRef: ref(j.order),
        event: j.order.event?.title ?? null,
        orderStatus: j.order.status,
        status: j.status,
        attempts: j.attempts,
        reason: j.manualReviewReason,
        lastError: j.lastError,
        nextAttemptAt: j.nextAttemptAt,
        invoiceStep: steps.invoice?.status ?? steps.creditNote?.status ?? null,
        einvoiceStep: steps.einvoice?.status ?? steps.creditNoteEinvoice?.status ?? null,
        createdAt: j.createdAt
      };
    }),
    recentRefunds: recentRefunds.map((r) => ({
      id: r.id,
      orderRef: ref(r.order),
      event: r.order.event?.title ?? null,
      amountMinor: r.amountMinor,
      status: r.status,
      errorCode: r.errorCode,
      createdAt: r.createdAt
    }))
  };
}

/** Geçici hatayla bekleyen tahsilat için bilet oluşturmayı yeniden dene */
export async function retryCaptureFulfillment(captureId: string) {
  await ensureDbConnection();
  const cap = await prisma.paymentCapture.findUnique({ where: { id: captureId } });
  if (!cap) throw new RefundRejectedError('capture_not_found', 'Tahsilat kaydı bulunamadı');
  if (cap.status !== 'captured') {
    throw new RefundRejectedError('capture_not_retryable', `Tahsilat durumu: ${cap.status}`);
  }
  return handleVerifiedPayment({
    provider: cap.provider as PaymentProviderName,
    verified: {
      orderId: cap.orderId,
      providerPaymentId: cap.providerPaymentId,
      amount: cap.amountMinor != null ? cap.amountMinor / 100 : undefined,
      currency: cap.currency
    },
    source: 'reconciliation'
  });
}

/** manual_review tahsilatı not ile kapat (ör. tutar farkı PSP panelinde düzeltildi) */
export async function resolveCaptureManually(params: {
  captureId: string;
  note: string;
  actorId: string;
  /** Para iade edildi diye kapatılıyorsa iyzico iade referansı (kanıt) */
  providerReference?: string;
}) {
  await ensureDbConnection();
  const note = params.note.trim();
  if (note.length < 5) throw new RefundRejectedError('note_required', 'Açıklama zorunlu (en az 5 karakter)');
  const reference = params.providerReference?.trim() || null;
  const res = await prisma.paymentCapture.updateMany({
    where: { id: params.captureId, status: { in: ['manual_review', 'refund_required'] } },
    data: {
      status: 'resolved',
      resolvedAt: new Date(),
      resolvedBy: params.actorId,
      resolutionNote: reference ? `${note} [kanıt:provider_panel:${reference}]` : note
    }
  });
  if (res.count === 0) throw new RefundRejectedError('capture_not_resolvable', 'Tahsilat bu durumda kapatılamaz');
  // Admin kararıyla kapatılan tahsilatın (belirsiz PSP durumu işareti dahil)
  // siparişi hâlâ bekliyorsa iptal edilir ve stok/kupon rezervasyonu bırakılır
  // (para hareketi yok). Ödenmiş siparişe dokunulmaz (failPendingOrder yalnızca
  // pending'i iptal eder). Geç gelen gerçek ödeme yine tahsilat akışıyla işlenir.
  const closed = await prisma.paymentCapture.findUnique({
    where: { id: params.captureId },
    select: { orderId: true, provider: true }
  });
  if (closed) {
    const { failPendingOrder } = await import('@/lib/services/orders');
    await failPendingOrder({
      orderId: closed.orderId,
      provider: closed.provider as PaymentProviderName
    });
  }
  const { logAccountingAudit } = await import('@/lib/accounting/audit');
  await logAccountingAudit({
    action: 'capture.manual_resolved',
    entityType: 'payment_capture',
    entityId: params.captureId,
    actorId: params.actorId,
    actorRole: 'admin',
    before: { status: 'manual_review|refund_required' },
    after: { status: 'resolved', note, providerReference: reference }
  });
}

/** GÖREV 03 — mutabakat çalıştırmaları + bulgular (filtreli; kişisel veri yok) */
export async function listReconciliation(
  f: FinanceFilters & { status?: string; type?: string; severity?: string; q?: string } = {}
) {
  await ensureDbConnection();
  const status = f.status === 'open' || f.status === 'acknowledged' || f.status === 'resolved' || f.status === 'ignored'
    ? f.status
    : undefined;
  const orderIds = await orderIdsFor(f);
  const window = f.from || f.to ? dateWindow(f, new Date()) : null;
  const where = findingWhere({ ...f, reconStatus: status, txId: f.txId ?? f.q }, window, orderIds);
  const [runs, findings, counts] = await Promise.all([
    prisma.providerReconRun.findMany({ orderBy: { startedAt: 'desc' }, take: 20 }),
    prisma.providerReconFinding.findMany({
      where: status ? where : { AND: [where, { status: { in: ['open', 'acknowledged'] } }] },
      orderBy: [{ severity: 'desc' }, { lastSeenAt: 'desc' }],
      take: 200
    }),
    prisma.providerReconFinding.groupBy({ by: ['type', 'status'], _count: { _all: true } })
  ]);
  const events = new Map<string, string | null>();
  const oids = [...new Set(findings.map((x) => x.orderId).filter((x): x is string => !!x))];
  if (oids.length) {
    const os = await prisma.order.findMany({ where: { id: { in: oids } }, select: { id: true, event: { select: { title: true } } } });
    for (const o of os) events.set(o.id, o.event?.title ?? null);
  }
  return {
    runs: runs.map((r) => ({
      id: r.id,
      mode: r.mode,
      scopeType: r.scopeType,
      scopeKey: r.scopeKey,
      status: r.status,
      trigger: r.trigger,
      startedAt: r.startedAt,
      finishedAt: r.finishedAt,
      pagesFetched: r.pagesFetched,
      transactionsSeen: r.transactionsSeen,
      findingsCount: r.findingsCount,
      errorCode: r.errorCode
    })),
    findings: findings.map((x) => ({
      id: x.id,
      type: x.type,
      label: (FINDING_TYPES as Record<string, { label: string }>)[x.type]?.label ?? x.type,
      severity: x.severity,
      status: x.status,
      orderId: x.orderId,
      orderRef: x.orderId?.slice(0, 8) ?? null,
      event: x.orderId ? events.get(x.orderId) ?? null : null,
      refundId: x.refundId,
      captureId: x.captureId,
      providerPaymentId: x.providerPaymentId,
      providerTxId: x.providerTxId,
      businessDate: x.businessDate,
      expectedMinor: x.expectedMinor,
      actualMinor: x.actualMinor,
      currency: x.currency,
      occurrences: x.occurrences,
      firstSeenAt: x.firstSeenAt,
      lastSeenAt: x.lastSeenAt,
      resolutionNote: x.resolutionNote,
      evidenceRef: x.evidenceRef
    })),
    countsByType: counts.map((c) => ({ type: c.type, status: c.status, count: (c._count as { _all: number })._all }))
  };
}
