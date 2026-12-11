import type { Prisma } from '@prisma/client';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { logAccountingAudit } from '@/lib/accounting/audit';
import { isUniqueViolation } from '@/lib/accounting/db-errors';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Hakediş tutarları: tahsil edilen (order.total) brüt kabul edilir.
 * Komisyon, indirim sonrası tahsilata orantılanır — indirim organizatörü fazla ödemez.
 */
export function computePayoutAmounts(params: {
  subtotal: number;
  total: number;
  commission: number;
}): { grossAmount: number; commissionAmount: number; netAmount: number } {
  const grossAmount = round2(Math.max(0, params.total));
  const subtotal = Math.max(0, params.subtotal);
  const scale = subtotal > 0 ? Math.min(1, grossAmount / subtotal) : 0;
  const commissionAmount = round2(Math.max(0, params.commission) * scale);
  const netAmount = round2(Math.max(0, grossAmount - commissionAmount));
  return { grossAmount, commissionAmount, netAmount };
}

export async function scheduleOrganizerPayout(params: {
  orderId: string;
  organizerId: string;
  eventId: string;
  /** Prefer passing order totals via computePayoutAmounts */
  grossAmount: number;
  commissionAmount: number;
  currency?: 'TRY' | 'USD' | 'EUR';
}) {
  await ensureDbConnection();

  // Sipariş başına tek hakediş (iptal edilmiş olsa da yeniden açılmaz).
  // DB: organizer_payouts_one_active_per_order (kısmi tekil indeks).
  const findExisting = () =>
    prisma.organizerPayout.findFirst({
      where: { orderId: params.orderId },
      orderBy: { createdAt: 'asc' }
    });
  const existing = await findExisting();
  if (existing) return existing;

  const netAmount = round2(params.grossAmount - params.commissionAmount);

  const event = await prisma.event.findUnique({
    where: { id: params.eventId },
    select: { endDate: true }
  });

  let payout;
  try {
    payout = await prisma.organizerPayout.create({
      data: {
        orderId: params.orderId,
        organizerId: params.organizerId,
        eventId: params.eventId,
        grossAmount: params.grossAmount,
        commissionAmount: params.commissionAmount,
        netAmount,
        currency: params.currency ?? 'TRY',
        status: 'scheduled',
        scheduledAt: event?.endDate ?? new Date()
      }
    });
  } catch (err) {
    // Eşzamanlı ikinci çağrı: kazanan satır döner, çift hakediş oluşmaz
    if (!isUniqueViolation(err)) throw err;
    const winner = await findExisting();
    if (winner) return winner;
    throw err;
  }

  await logAccountingAudit({
    action: 'payout.scheduled',
    entityType: 'organizer_payout',
    entityId: payout.id,
    after: { netAmount, scheduledAt: payout.scheduledAt }
  });

  return payout;
}

export async function markPayoutPaid(params: {
  payoutId: string;
  paymentRef: string;
  paidBy: string;
  ibanSnapshot?: string | null;
}) {
  await ensureDbConnection();

  const payout = await prisma.organizerPayout.findUnique({
    where: { id: params.payoutId },
    include: {
      organizer: {
        select: {
          billingProfiles: {
            where: { deletedAt: null },
            orderBy: { createdAt: 'asc' },
            take: 1,
            select: { iban: true }
          }
        }
      }
    }
  });

  if (!payout) throw new Error('Hakediş kaydı bulunamadı');
  if (payout.status === 'paid') return payout;
  if (payout.status === 'cancelled' || payout.status === 'failed') {
    throw new Error('İptal veya başarısız hakediş ödenemez');
  }
  if (payout.status !== 'pending' && payout.status !== 'scheduled') {
    throw new Error('Yalnızca bekleyen/planlı hakedişler ödenebilir');
  }

  const paymentRef = params.paymentRef.trim();
  if (!paymentRef) throw new Error('Ödeme referansı zorunlu');

  const ibanSnapshot =
    params.ibanSnapshot?.trim() ||
    payout.ibanSnapshot ||
    payout.organizer.billingProfiles[0]?.iban ||
    null;

  const updated = await prisma.organizerPayout.update({
    where: { id: payout.id },
    data: {
      status: 'paid',
      paidAt: new Date(),
      paymentRef,
      paidBy: params.paidBy,
      ibanSnapshot
    }
  });

  await logAccountingAudit({
    action: 'payout.paid',
    entityType: 'organizer_payout',
    entityId: updated.id,
    actorId: params.paidBy,
    before: { status: payout.status },
    after: {
      status: 'paid',
      paymentRef,
      ibanSnapshot,
      netAmount: updated.netAmount
    }
  });

  return updated;
}

export async function cancelPayout(params: {
  payoutId: string;
  actorId?: string;
  reason?: string;
}) {
  await ensureDbConnection();

  const payout = await prisma.organizerPayout.findUnique({
    where: { id: params.payoutId }
  });
  if (!payout) throw new Error('Hakediş kaydı bulunamadı');
  if (payout.status === 'cancelled') return payout;
  if (payout.status === 'paid') {
    throw new Error('Ödenmiş hakediş iptal edilemez');
  }

  const updated = await prisma.organizerPayout.update({
    where: { id: payout.id },
    data: {
      status: 'cancelled',
      metadata: {
        ...(typeof payout.metadata === 'object' &&
        payout.metadata !== null &&
        !Array.isArray(payout.metadata)
          ? (payout.metadata as Record<string, unknown>)
          : {}),
        cancelReason: params.reason ?? 'manual_cancel',
        cancelledAt: new Date().toISOString()
      }
    }
  });

  await logAccountingAudit({
    action: 'payout.cancelled',
    entityType: 'organizer_payout',
    entityId: updated.id,
    actorId: params.actorId,
    before: { status: payout.status },
    after: { status: 'cancelled', reason: params.reason ?? 'manual_cancel' }
  });

  return updated;
}

/** İade: siparişe bağlı bekleyen/planlı hakedişleri iptal et */
export async function cancelPayoutsForOrder(orderId: string, reason = 'order_refund') {
  await ensureDbConnection();

  const payouts = await prisma.organizerPayout.findMany({
    where: {
      orderId,
      status: { in: ['pending', 'scheduled'] }
    }
  });

  const results = [];
  for (const payout of payouts) {
    results.push(
      await cancelPayout({
        payoutId: payout.id,
        reason
      })
    );
  }
  return results;
}

/**
 * İade sonrası hakediş düzeltmesi (kuruş). İade edilen brüt tutar hakedişin
 * brütüyle sınırlanır; komisyon payı orantılı (yarım yukarı) düşülür, kalan
 * net düzeltmedir.
 */
export function computePayoutRefundAdjustment(params: {
  grossMinor: number;
  commissionMinor: number;
  /** Bu hakedişe daha önce kaydedilmiş düzeltmelerin brüt toplamı */
  alreadyAdjustedGrossMinor: number;
  refundedMinor: number;
}): { grossAdjMinor: number; commissionAdjMinor: number; netAdjMinor: number } {
  const room = Math.max(0, params.grossMinor - params.alreadyAdjustedGrossMinor);
  const grossAdjMinor = Math.max(0, Math.min(params.refundedMinor, room));
  const commissionAdjMinor =
    params.grossMinor > 0
      ? Number(
          (BigInt(params.commissionMinor) * BigInt(grossAdjMinor) * BigInt(2) + BigInt(params.grossMinor)) /
            (BigInt(2) * BigInt(params.grossMinor))
        )
      : 0;
  return { grossAdjMinor, commissionAdjMinor, netAdjMinor: grossAdjMinor - commissionAdjMinor };
}

/**
 * Kısmi (veya ödenmiş hakedişte tam) iade sonrası organizatör hakediş
 * düzeltmesini İNCELEME KUYRUĞUNA yazar (payout metadata.refundAdjustments,
 * status=pending_review). Hakediş tutarı otomatik değiştirilmez; ödenmiş
 * hakediş için otomatik geri alma veya banka tahsilatı BAŞLATILMAZ. Hakediş
 * inceleme sınıflandırması (payout-review) kaydı "İnceleme gerekli" gösterir.
 * Aynı iade anahtarıyla ikinci çağrı yeni kayıt açmaz (idempotent).
 */
export async function recordPayoutRefundAdjustment(params: {
  orderId: string;
  /** refund:<paymentRefundId> | bank:<bankRefundRequestId> */
  refundKey: string;
  refundedMinor: number;
}): Promise<{ payoutId: string; netAdjMinor: number } | null> {
  await ensureDbConnection();
  if (!(params.refundedMinor > 0)) return null;
  const minor = (v: number) => Math.round(v * 100);
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM organizer_payouts WHERE order_id = ${params.orderId}::uuid ORDER BY created_at ASC FOR UPDATE`;
    if (locked.length === 0) {
      await logAccountingAudit(
        {
          action: 'payout.refund_adjustment_no_payout',
          entityType: 'order',
          entityId: params.orderId,
          after: { refundKey: params.refundKey, refundedMinor: params.refundedMinor }
        },
        tx
      );
      return null;
    }
    const payouts = await tx.organizerPayout.findMany({ where: { id: { in: locked.map((l) => l.id) } } });
    const payout =
      payouts.find((p) => p.status === 'paid') ??
      payouts.find((p) => p.status === 'pending' || p.status === 'scheduled');
    if (!payout) return null; // iptal / başarısız hakediş: düzeltilecek bir şey yok
    const meta =
      payout.metadata && typeof payout.metadata === 'object' && !Array.isArray(payout.metadata)
        ? (payout.metadata as Record<string, unknown>)
        : {};
    const list = Array.isArray(meta.refundAdjustments)
      ? (meta.refundAdjustments as Array<Record<string, unknown>>)
      : [];
    const existing = list.find((a) => a.key === params.refundKey);
    if (existing) return { payoutId: payout.id, netAdjMinor: Number(existing.netAdjMinor ?? 0) };
    const alreadyAdjustedGrossMinor = list.reduce(
      (s, a) => s + (typeof a.grossAdjMinor === 'number' ? a.grossAdjMinor : 0),
      0
    );
    const adj = computePayoutRefundAdjustment({
      grossMinor: minor(payout.grossAmount),
      commissionMinor: minor(payout.commissionAmount),
      alreadyAdjustedGrossMinor,
      refundedMinor: params.refundedMinor
    });
    const entry = {
      key: params.refundKey,
      refundedMinor: params.refundedMinor,
      ...adj,
      payoutStatusAtRecord: payout.status,
      status: 'pending_review',
      createdAt: new Date().toISOString(),
      ...(payout.status === 'paid'
        ? { note: 'Hakediş ödenmiş: otomatik geri alma ve banka tahsilatı yapılmaz; admin kararı gerekir' }
        : {})
    };
    await tx.organizerPayout.update({
      where: { id: payout.id },
      data: { metadata: { ...meta, refundAdjustments: [...list, entry] } as Prisma.InputJsonValue }
    });
    await logAccountingAudit(
      {
        action: 'payout.refund_adjustment_queued',
        entityType: 'organizer_payout',
        entityId: payout.id,
        before: { status: payout.status, netAmount: payout.netAmount },
        after: { orderId: params.orderId, ...entry }
      },
      tx
    );
    return { payoutId: payout.id, netAdjMinor: adj.netAdjMinor };
  });
}
