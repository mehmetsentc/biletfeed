/**
 * GÖREV 02 — Admin finansal gözlem (İade işlemleri sayfası).
 * Yalnızca operasyonel kuyruk; geniş mutabakat panosu GÖREV 03 kapsamındadır.
 * Müşteri kişisel verisi döndürülmez (sipariş referansı, etkinlik, tutar, durum).
 */
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { handleVerifiedPayment } from '@/lib/payments/captures';
import { RefundRejectedError } from '@/lib/payments/refunds';
import type { PaymentProviderName } from '@/lib/payments/types';
import { financialFlagsSummary } from '@/lib/payments/financial-flags';
import { toMinor } from '@/lib/payments/money';

const DAY = 24 * 60 * 60 * 1000;

export async function getFinanceOverview(now = new Date()) {
  await ensureDbConnection();
  const since = new Date(now.getTime() - 30 * DAY);

  const [
    capturesFulfilled30d,
    failedPayments30d,
    paidWithoutTickets,
    captureQueue,
    refundQueue,
    recentRefunds,
    refundCounts,
    accountingQueue,
    accountingCounts
  ] = await Promise.all([
    prisma.paymentCapture.count({ where: { status: 'fulfilled', createdAt: { gte: since } } }),
    prisma.transaction.count({ where: { status: 'failed', updatedAt: { gte: since } } }),
    prisma.order.findMany({
      where: {
        status: 'paid',
        total: { gt: 0 },
        deletedAt: null,
        paymentProvider: { notIn: ['free', 'invitation'] },
        purchasedTickets: { none: {} }
      },
      select: { id: true, total: true, paidAt: true, paymentProvider: true, event: { select: { title: true } } },
      orderBy: { paidAt: 'desc' },
      take: 50
    }),
    prisma.paymentCapture.findMany({
      where: { status: { in: ['captured', 'refund_required', 'manual_review'] } },
      include: { order: { select: { id: true, total: true, status: true, event: { select: { title: true } } } } },
      orderBy: { createdAt: 'asc' },
      take: 100
    }),
    prisma.paymentRefund.findMany({
      where: { status: { in: ['pending', 'processing', 'unknown', 'manual_review'] } },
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
    })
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
        refundQueue.filter((r) => r.status === 'manual_review').length,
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
